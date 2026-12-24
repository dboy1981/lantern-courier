// 玩法：在驿站领信，送到八户人家，躲开影子，别让灯油烧完。
import Phaser from 'phaser';
import { clock, saved } from './shell.js';
import { people } from './map.js';
import { buildMap } from './tiles.js';

// 调难度改这里。距离是像素，一格是 16；速度是每秒多少像素；时间是毫秒
const rules = {
  hearts: 3,
  walk: 66,
  dash: { speed: 240, time: 170, wait: 1000 },
  hurtPause: 1500, // 受伤以后，这么久不会再受伤
  lantern: { full: 96, empty: 34 }, // 手里的灯笼照多远，油满的时候和烧完的时候
  oil: { lasts: 32, fill: 1.4 }, // 一盏油烧多少秒，在亮着的灯下多少秒补满
  bag: { size: 3, slower: 0.07 }, // 一次最多带几封信，每多一封走慢多少
  post: 26, // 离驿站多近能领信
  lamp: 84, // 灯柱守住多大一圈，影子进不来
  reach: 17, // 走到多近，灯会亮
  shadow: { roam: 18, chase: 40, faster: 2.5, flee: 80, sees: 96, dark: 56 } // faster 是每亮一盏灯，追得快多少；dark 是灯油烧完时，影子多看见多远
};
const colors = { night: 0x55609c, dawn: 0xfff0dc, dark: 0x1c2140, light: 0xffd6a6, flame: 0xffb35c, firefly: 0xe9ff8a, calm: 0xa9b8ff, angry: 0xff8f9e };

const scale = [0, 200, 400, 700, 900, 1200, 1400, 1600]; // 每点亮一盏，音高往上走一级，100 是半个音
const gap = (a, b) => Phaser.Math.Distance.Between(a.x, a.y, b.x, b.y);
const spot = ({ x, y }) => ({ x: Math.round(x), y: Math.round(y) });
const cell = pixels => Math.floor(pixels / 16);

export class Night extends Phaser.Scene {
  constructor(controls, shell) {
    super('night');
    Object.assign(this, { controls, shell });
  }

  init({ playing = false }) {
    this.playing = playing;
    this.won = false;
    this.hearts = rules.hearts;
    this.letters = 0;
    this.oil = 1;
    this.elapsed = 0;
    this.dashUntil = this.dashReady = this.hurtUntil = 0;
  }

  preload() {
    this.load.setPath('assets');
    this.load.image('town', 'town.png');
    this.load.spritesheet('dungeon', 'dungeon.png', { frameWidth: 16, frameHeight: 16 });
    this.load.spritesheet('lamp', 'lamp.png', { frameWidth: 16, frameHeight: 32 });
    this.load.image('letter', 'letter.png');
    for (const name of ['light', 'dash', 'hurt', 'letter']) this.load.audio(name, `sounds/${name}.wav`);
    this.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, ({ src }) => { throw Error(`没能载入 ${src}`); });
  }

  create() {
    this.lights.enable().setAmbientColor(colors.night);
    this.ambient = colors.night;
    this.makeGlow();

    const map = buildMap();
    this.solid = map.solid;
    this.addLayer(map.ground, -2);
    const walls = this.addLayer(map.below, -1);
    this.addLayer(map.above, 10_000);
    walls.forEachTile(tile => { if (map.solid[tile.y][tile.x]) tile.setCollision(true); });

    this.home = this.addLamp(map.home);
    this.lamps = map.lamps.map((place, i) => ({ ...this.addLamp(place), name: people[i][0], thanks: people[i][1] }));
    this.shine(this.home);

    // feet 是人物站的那一小块，碰撞和远近都按它算；look 是看得见的样子
    this.feet = this.add.zone(map.start.x, map.start.y, 8, 6);
    this.physics.add.existing(this.feet);
    this.physics.add.collider(this.feet, walls);
    this.ground = this.add.ellipse(0, 0, 11, 5, 0x000000, 0.35);
    this.look = this.add.sprite(0, 0, 'dungeon', 99).setOrigin(0.5, 1);
    this.lantern = this.lights.addLight(map.start.x, map.start.y, rules.lantern.full, colors.light, 0.5, 36); // 最后一个数是光有多高，越高照得越匀
    this.facing = { x: 1, y: 0 };
    // 背着的信，叠在头顶上；驿站还有信时，灯上飘着一封
    this.carried = Array.from({ length: rules.bag.size }, () => this.add.image(0, 0, 'letter').setDepth(10_004).setVisible(false));
    this.waiting = this.add.image(map.home.x, map.home.y - 34, 'letter').setDepth(10_004);

    this.shadows = map.shadows.map(place => {
      const shadow = this.physics.add.sprite(place.x, place.y, 'dungeon', 121).setTint(colors.calm).setDepth(10_003); // 影子能穿过树和房子
      return Object.assign(shadow, { home: place, goal: place, scaredUntil: 0 });
    });

    this.firefly = this.add.image(map.start.x + 14, map.start.y - 14, 'glow').setTint(colors.firefly).setScale(0.16).setDepth(10_001).setBlendMode(Phaser.BlendModes.ADD);
    this.fireflyLight = this.lights.addLight(this.firefly.x, this.firefly.y, 26, colors.firefly, 0.4, 8);

    this.sparks = this.add.particles(0, 0, '__WHITE', {
      emitting: false, lifespan: { min: 300, max: 800 }, speed: { min: 20, max: 80 }, gravityY: 60,
      scale: { start: 0.5, end: 0 }, tint: [0xffffff, 0xfee761, 0xfeae34]
    }).setDepth(10_002);

    this.cameras.main.setBounds(0, 0, map.width * 16, map.height * 16).startFollow(this.feet, true, 0.12, 0.12);
    this.drawPlayer(0);

    this.shell.show({ lit: 0, total: this.lamps.length, hearts: this.hearts, letters: 0, time: clock(0) });
    this.showOil();
    if (this.playing) this.hint('go', '带上信，跟着萤火虫去找收信的人');
    else this.shell.ready();
  }

  // 一层地图。tiles 是二维的图块编号，-1 是空的
  addLayer(tiles, depth) {
    const map = this.make.tilemap({ data: tiles, tileWidth: 16, tileHeight: 16 });
    const sets = [map.addTilesetImage('town', 'town', 16, 16, 0, 0, 0), map.addTilesetImage('dungeon', 'dungeon', 16, 16, 0, 0, 132)];
    return map.createLayer(0, sets, 0, 0).setDepth(depth).setLighting(true);
  }

  // 中间亮、四周淡的圆，灯和萤火虫的光晕都用它
  makeGlow() {
    if (this.textures.exists('glow')) return;
    const texture = this.textures.createCanvas('glow', 64, 64);
    const fade = texture.context.createRadialGradient(32, 32, 0, 32, 32, 32);
    fade.addColorStop(0, 'rgba(255,255,255,1)');
    fade.addColorStop(0.3, 'rgba(255,255,255,.35)');
    fade.addColorStop(1, 'rgba(255,255,255,0)');
    texture.context.fillStyle = fade;
    texture.context.fillRect(0, 0, 64, 64);
    texture.refresh();
  }

  addLamp({ x, y }) {
    const post = this.add.image(x, y + 6, 'lamp', 0).setOrigin(0.5, 1).setDepth(y + 6).setLighting(true);
    return { x, y, post, lit: false };
  }

  // 点亮一盏灯
  shine(lamp) {
    lamp.lit = true;
    lamp.post.setFrame(1).setLighting(false);
    lamp.light = this.lights.addLight(lamp.x, lamp.y - 8, 1, colors.light, 0.9, 55);
    const ring = this.add.circle(lamp.x, lamp.y, rules.lamp, colors.flame, 0.07).setStrokeStyle(1, colors.flame, 0.3).setDepth(-0.5).setScale(0.1); // 影子进不来的范围
    lamp.glow = this.add.image(lamp.x, lamp.y - 16, 'glow').setTint(colors.flame).setBlendMode(Phaser.BlendModes.ADD).setDepth(lamp.y + 7).setAlpha(0.7);
    this.tweens.add({ targets: lamp.light, radius: rules.lamp * 1.8, duration: 700, ease: 'Back.easeOut' });
    this.tweens.add({ targets: ring, scale: 1, duration: 700, ease: 'Back.easeOut' });
  }

  update(now, delta) {
    this.flicker(now);
    this.guide(now);
    if (!this.playing) return;
    this.elapsed += delta / 1000;
    this.shell.show({ time: clock(this.elapsed) });
    this.movePlayer(now);
    this.drawPlayer(now);
    this.burnOil(delta / 1000);
    this.moveShadows(now);
    if (!this.playing) return; // 刚被影子碰灭了灯笼
    if (gap(this.home, this.feet) < rules.post) this.takeLetters();
    const lamp = this.lamps.find(lamp => !lamp.lit && gap(lamp, this.feet) < rules.reach);
    if (lamp && this.letters) this.lightUp(lamp);
    else if (lamp) this.shell.say(`没有给${lamp.name}的信了，先回驿站领`);
  }

  // 驿站里还剩几封，不算背着的
  get left() { return this.lamps.filter(lamp => !lamp.lit).length - this.letters; }

  takeLetters() {
    const taken = Math.min(rules.bag.size - this.letters, this.left);
    if (!taken) return;
    this.letters += taken;
    this.shell.show({ letters: this.letters });
    this.sound.play('letter', { volume: 0.4 });
    if (this.lamps.some(lamp => lamp.lit)) this.shell.say(this.left ? `又领了 ${taken} 封，驿站还剩 ${this.left} 封` : `最后 ${taken} 封，送完天就亮了`);
  }

  // 灯油一直在烧，站在亮着的灯下就补满。油越少，灯笼照得越近，影子看得越远
  burnOil(seconds) {
    const lit = [this.home, ...this.lamps].some(lamp => lamp.lit && gap(lamp, this.feet) < rules.lamp);
    this.oil = Phaser.Math.Clamp(this.oil + (lit ? seconds / rules.oil.fill : -seconds / rules.oil.lasts), 0, 1);
    this.lantern.radius = Phaser.Math.Linear(rules.lantern.empty, rules.lantern.full, this.oil);
    if (this.oil < 0.35) this.hint('oil', '灯油不多了，走到亮着的灯下就能补满');
    this.showOil();
  }

  showOil() {
    const bar = document.getElementById('oil');
    const value = Math.round(this.oil * 100);
    if (bar.value !== value) bar.value = value;
    bar.classList.toggle('low', this.oil < 0.35);
  }

  movePlayer(now) {
    const { body } = this.feet;
    const walk = rules.walk * (1 - rules.bag.slower * this.letters);
    const { x, y } = this.controls.move;
    const length = Math.hypot(x, y);
    if (length) this.facing = { x: x / length, y: y / length };
    if (this.controls.take() && now > this.dashReady) {
      this.dashUntil = now + rules.dash.time;
      this.dashReady = now + rules.dash.wait;
      this.sound.play('dash', { volume: 0.5 });
    }
    if (now < this.dashUntil) {
      body.setVelocity(this.facing.x * rules.dash.speed, this.facing.y * rules.dash.speed);
      this.leaveTrail();
    } else if (now > this.hurtUntil - rules.hurtPause + 150) { // 刚被撞开的一小会儿，控制不了
      body.setVelocity(x * walk, y * walk);
      this.roundCorner(x, y);
    }
  }

  // 正前方是空的，只是蹭到了旁边的墙角，就往格子中间挪，顺着滑过去
  roundCorner(x, y) {
    const { feet, feet: { body } } = this;
    const nudge = at => Math.sign(cell(at) * 16 + 8 - at) * rules.walk;
    const { up, down, left, right } = body.blocked;
    if (Math.abs(y) > Math.abs(x)) {
      if ((up || down) && !this.solid[cell(feet.y + Math.sign(y) * 8)][cell(feet.x)]) body.setVelocityX(nudge(feet.x));
    } else if ((left || right) && !this.solid[cell(feet.y)][cell(feet.x + Math.sign(x) * 8)]) body.setVelocityY(nudge(feet.y));
  }

  drawPlayer(now) {
    const { feet, look, lantern, ground } = this;
    const moving = feet.body.speed > 5;
    const hop = moving ? Math.abs(Math.sin(now / 75)) * 2.5 : 0;
    look.setPosition(feet.x, feet.y + 4 - hop).setDepth(feet.y + 4).setFlipX(this.facing.x < 0);
    look.setAlpha(now < this.hurtUntil && Math.floor(now / 90) % 2 ? 0.35 : 1);
    ground.setPosition(feet.x, feet.y + 3).setDepth(feet.y + 3);
    lantern.setPosition(feet.x, feet.y - 4);
    this.carried.forEach((letter, i) => letter.setVisible(i < this.letters).setPosition(look.x, look.y - 21 - i * 5 - Math.sin(now / 200 + i) * 0.6));
    this.waiting.setVisible(this.left > 0).setY(this.home.y - 34 - Math.sin(now / 350) * 2);
  }

  // 冲刺时身后留下几个淡淡的影子
  leaveTrail() {
    const ghost = this.add.image(this.look.x, this.look.y, 'dungeon', 99).setOrigin(0.5, 1).setFlipX(this.look.flipX).setAlpha(0.4).setDepth(this.look.depth - 1);
    this.tweens.add({ targets: ghost, alpha: 0, duration: 220, onComplete: () => ghost.destroy() });
  }

  moveShadows(now) {
    const { feet } = this;
    const lights = [this.home, ...this.lamps].filter(lamp => lamp.lit);
    const safe = lights.some(lamp => gap(lamp, feet) < rules.lamp);
    const sees = rules.shadow.sees + rules.shadow.dark * (1 - this.oil);
    const chase = rules.shadow.chase + rules.shadow.faster * (lights.length - 1);
    for (const shadow of this.shadows) {
      const toPlayer = gap(shadow, feet);
      const lamp = lights.find(lamp => gap(lamp, shadow) < rules.lamp + 8);
      let from = null; // 要躲开的东西
      let to = shadow.goal;
      let speed = rules.shadow.roam;
      if (lamp) from = lamp;
      else if (now < shadow.scaredUntil) from = feet;
      const chasing = !from && !safe && toPlayer < sees;
      if (from) speed = rules.shadow.flee;
      else if (chasing) [to, speed] = [feet, chase];
      else if (gap(shadow, shadow.goal) < 4 || !shadow.goal) shadow.goal = this.somewhereNear(shadow.home);

      const angle = from ? Phaser.Math.Angle.BetweenPoints(from, shadow) : Phaser.Math.Angle.BetweenPoints(shadow, to);
      shadow.setVelocity(Math.cos(angle) * speed, Math.sin(angle) * speed);
      shadow.setTint(chasing ? colors.angry : colors.calm).setFlipX(shadow.body.velocity.x < 0);
      shadow.setAlpha(0.7 + Math.sin(now / 260 + shadow.home.x) * 0.15);

      if (chasing) this.hint('chased', '影子追来了！躲到灯旁边，或者冲刺穿过去');
      if (toPlayer < 11) this.touchShadow(shadow, now);
    }
  }

  somewhereNear({ x, y }) {
    return { x: x + Phaser.Math.Between(-48, 48), y: y + Phaser.Math.Between(-48, 48) };
  }

  touchShadow(shadow, now) {
    if (now < shadow.scaredUntil) return;
    shadow.scaredUntil = now + 2200;
    if (now < this.dashUntil + 60) { // 冲刺能把影子冲散
      this.sparks.setParticleTint(colors.calm).explode(8, shadow.x, shadow.y);
      return;
    }
    if (now < this.hurtUntil) return;
    this.hearts -= 1;
    this.hurtUntil = now + rules.hurtPause;
    this.shell.show({ hearts: this.hearts });
    this.sound.play('hurt', { volume: 0.7 });
    this.cameras.main.shake(160, 0.012);
    const angle = Phaser.Math.Angle.BetweenPoints(shadow, this.feet);
    this.feet.body.setVelocity(Math.cos(angle) * 160, Math.sin(angle) * 160);
    if (!this.hearts) this.lose();
  }

  // 信送到了，这家点亮门口的灯
  lightUp(lamp) {
    this.letters -= 1;
    this.shine(lamp);
    const lit = this.lamps.filter(lamp => lamp.lit).length;
    this.shell.show({ lit, letters: this.letters });
    this.shell.say(`${lamp.name}：${lamp.thanks}`);
    this.sound.play('light', { detune: scale[(lit - 1) % scale.length], volume: 0.6 });
    this.sparks.setParticleTint(0xfee761).explode(18, lamp.x, lamp.y - 16);
    if (lit === this.lamps.length) this.win();
  }

  win() {
    this.playing = false;
    this.won = true;
    this.hideLetters();
    this.feet.body.stop();
    this.look.setAlpha(1);
    for (const shadow of this.shadows) {
      shadow.setVelocity(0);
      this.tweens.add({ targets: shadow, alpha: 0, scale: 1.6, duration: 900 });
    }
    this.fadeAmbient(colors.dawn, 2400);
    [0, 400, 700, 1200].forEach((detune, i) => this.time.delayedCall(500 + i * 170, () => this.sound.play('light', { detune, volume: 0.6 })));

    const seconds = Math.round(this.elapsed * 10) / 10;
    const best = saved.get('best');
    if (!best || seconds < best) saved.set('best', seconds);
    this.time.delayedCall(2700, () => this.shell.over('won', {
      result: seconds.toFixed(1),
      best: !best ? '下次试试更快。' : seconds < best ? `比上次最快的 ${best.toFixed(1)} 秒还快！` : `最快的一次是 ${best.toFixed(1)} 秒。`
    }));
  }

  hideLetters() {
    for (const letter of [...this.carried, this.waiting]) letter.setVisible(false);
  }

  lose() {
    this.playing = false;
    this.hideLetters();
    this.feet.body.stop();
    this.look.setAlpha(1).setAngle(90).setOrigin(0.5, 0.7);
    for (const shadow of this.shadows) shadow.setVelocity(0);
    this.tweens.add({ targets: this.lantern, intensity: 0, duration: 900 });
    this.fadeAmbient(colors.dark, 900);
    this.time.delayedCall(1300, () => this.shell.over('lost', {}));
  }

  fadeAmbient(color, duration) {
    const from = Phaser.Display.Color.ValueToColor(this.ambient);
    const to = Phaser.Display.Color.ValueToColor(color);
    this.tweens.addCounter({
      from: 0, to: 100, duration,
      onUpdate: tween => {
        const { r, g, b } = Phaser.Display.Color.Interpolate.ColorWithColor(from, to, 100, tween.getValue());
        this.lights.setAmbientColor(Phaser.Display.Color.GetColor(r, g, b));
      }
    });
  }

  // 火苗轻轻晃
  flicker(now) {
    for (const lamp of [this.home, ...this.lamps]) {
      if (lamp.lit) lamp.light.setIntensity(0.9 + Math.sin(now / 130 + lamp.x) * 0.05 + Math.sin(now / 47 + lamp.y) * 0.03);
    }
  }

  // 萤火虫飞在前面，有信就指着最近的一户，没信就指着驿站
  guide(now) {
    const { feet, firefly } = this;
    const dark = this.lamps.filter(lamp => !lamp.lit).sort((a, b) => gap(a, feet) - gap(b, feet));
    const next = this.letters || !dark.length ? dark[0] : this.home;
    const angle = next ? Phaser.Math.Angle.BetweenPoints(feet, next) : -Math.PI / 2;
    const far = next ? Math.min(26, gap(next, feet)) : 20;
    const x = feet.x + Math.cos(angle) * far + Math.sin(now / 310) * 4;
    const y = feet.y - 8 + Math.sin(angle) * far + Math.cos(now / 230) * 4;
    firefly.setPosition(Phaser.Math.Linear(firefly.x, x, 0.07), Phaser.Math.Linear(firefly.y, y, 0.07));
    this.fireflyLight.setPosition(firefly.x, firefly.y);
  }

  // 停下来，换成白天，拉远镜头看整张地图
  overview() {
    const { main } = this.cameras;
    const [width, height] = [this.solid[0].length * 16, this.solid.length * 16];
    this.scene.pause();
    this.lights.setAmbientColor(0xffffff).lights.length = 0;
    main.stopFollow().removeBounds().setZoom(Math.min(main.width / width, main.height / height)).centerOn(width / 2, height / 2);
  }

  // 每种提示只说一次
  hint(name, text) {
    this.told ??= new Set();
    if (this.told.has(name)) return;
    this.told.add(name);
    this.shell.say(text);
  }

  get state() {
    if (!this.feet) return {};
    const { hearts, won, elapsed, feet, lamps, shadows } = this;
    return {
      done: won || !hearts, won, hearts,
      collected: lamps.filter(lamp => lamp.lit).length, total: lamps.length,
      letters: this.letters, oil: Math.round(this.oil * 100) / 100, seconds: Math.round(elapsed * 10) / 10,
      player: spot(feet), post: spot(this.home), lamps: lamps.filter(lamp => !lamp.lit).map(spot), shadows: shadows.map(spot)
    };
  }
}
