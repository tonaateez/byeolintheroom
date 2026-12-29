import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

export type ByeolMode = 'idle' | 'studying' | 'resting' | 'sleeping'
export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'snow'
interface Opts {
  onBubble: (x: number, y: number) => void
  onStatus: (place: string, mode: ByeolMode) => void
}
const SPOTS = {
  desk: { pos: new THREE.Vector3(-2.55, 0, -1.55), place: '机', face: Math.PI },
  sofa: { pos: new THREE.Vector3(2.35, 0, 0.85), place: 'ソファ', face: -Math.PI / 2 },
  bed: { pos: new THREE.Vector3(2.45, 0, -2.25), place: 'ベッド', face: Math.PI },
  window: { pos: new THREE.Vector3(0.7, 0, -2.45), place: '窓辺', face: Math.PI },
  rug: { pos: new THREE.Vector3(-0.3, 0, 0.7), place: 'ラグの上', face: 0.4 },
  shelf: { pos: new THREE.Vector3(-2.95, 0, 0.55), place: '本棚の前', face: -Math.PI / 2 },
}
type SpotName = keyof typeof SPOTS
const mat = (color: number, rough = 0.85) => new THREE.MeshStandardMaterial({ color, roughness: rough })
function box(w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color))
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m
}
function roundedStarShape(outer: number, inner: number) {
  const pts: THREE.Vector2[] = []
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2
    pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r))
  }
  const s = new THREE.Shape()
  for (let i = 0; i < 10; i++) {
    const p = pts[i], q = pts[(i + 1) % 10]
    const mid = p.clone().add(q).multiplyScalar(0.5)
    if (i === 0) s.moveTo(mid.x, mid.y)
    s.quadraticCurveTo(q.x, q.y, q.clone().add(pts[(i + 2) % 10]).multiplyScalar(0.5).x,
      q.clone().add(pts[(i + 2) % 10]).multiplyScalar(0.5).y)
  }
  return s
}

export class RoomScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private raf = 0; private clock = new THREE.Clock()
  private azimuth = 0.45; private targetAzimuth = 0.45; private radius = 8.6
  private walls: { group: THREE.Group; dir: THREE.Vector3; mats: THREE.Material[] }[] = []
  private byeol = new THREE.Group()
  private placeholder = new THREE.Group()
  private glb: THREE.Group | null = null
  private mixer: THREE.AnimationMixer | null = null
  private legL!: THREE.Object3D; private legR!: THREE.Object3D
  private armL!: THREE.Object3D; private armR!: THREE.Object3D
  private outfitMat!: THREE.MeshStandardMaterial; private shoeMat!: THREE.MeshStandardMaterial
  private headItems: Record<string, THREE.Object3D> = {}
  private mode: ByeolMode = 'idle'
  private spot: SpotName = 'rug'; private walking = false
  private wanderTimer = 6; private faceAngle = 0.4
  private sky!: THREE.ShaderMaterial
  private skyPane!: THREE.Mesh
  private curtains: { mesh: THREE.Mesh; base: Float32Array }[] = []
  private lampLight!: THREE.PointLight; private deskLight!: THREE.PointLight
  private sun!: THREE.DirectionalLight; private hemi!: THREE.HemisphereLight
  private extras: Record<string, THREE.Object3D> = {}
  private disposed = false
  private hour = new Date().getHours() + new Date().getMinutes() / 60
  private weather: WeatherKind = 'clear'
  private lightLevel = 0.8

  constructor(private canvas: HTMLCanvasElement, private opts: Opts) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.12
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    this.scene.environmentIntensity = 0.55
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100)
    this.buildRoom(); this.buildByeol(); this.tryLoadGlb()
    this.bindDrag(); this.resize()
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!)
    this.applyEnv(); this.loop()
  }
  // ---------- public ----------
  setMode(mode: ByeolMode) {
    if (mode === this.mode) return
    this.mode = mode
    const dest: SpotName = mode === 'studying' ? 'desk' : mode === 'resting' ? 'sofa' : mode === 'sleeping' ? 'bed' : 'rug'
    this.goTo(dest)
  }
  setEnv(hour: number, weather: WeatherKind) { this.hour = hour; this.weather = weather; this.applyEnv() }
  setLight(v: number) { this.lightLevel = v; this.applyEnv() }
  setRoomItems(ids: string[]) { for (const [k, o] of Object.entries(this.extras)) o.visible = ids.includes(k) }
  setEquipped(eq: { head?: string; outfit?: string; shoes?: string }) {
    for (const [k, o] of Object.entries(this.headItems)) o.visible = eq.head === k
    this.outfitMat.color.set(eq.outfit === 'pajama' ? 0xa9c6de : eq.outfit === 'sailor' ? 0xf2ede2 : 0x7d9fbd)
    this.shoeMat.color.set(eq.shoes === 'whiteshoes' ? 0xf5f1e8 : eq.shoes === 'navyshoes' ? 0x2c3a5e : 0x9a6a4a)
  }
  dispose() { this.disposed = true; cancelAnimationFrame(this.raf); this.renderer.dispose() }

  // ---------- room ----------
  private addWall(group: THREE.Group, dir: THREE.Vector3) {
    const mats: THREE.Material[] = []
    group.traverse(o => {
      const m = o as THREE.Mesh
      if (m.material) { const mm = (m.material as THREE.Material).clone(); mm.transparent = true; m.material = mm; mats.push(mm) }
    })
    this.scene.add(group); this.walls.push({ group, dir, mats })
  }
  private buildRoom() {
    const W = 8, D = 7, H = 3.7
    const floor = box(W, 0.12, D, 0xc9a87c, 0, -0.06, 0); this.scene.add(floor)
    for (let i = -3; i <= 3; i++) this.scene.add(box(0.03, 0.005, D, 0xb8946a, i * 1.14, 0.003, 0))
    const rug = new THREE.Mesh(new THREE.CircleGeometry(1.7, 40), mat(0x8fa8c8))
    rug.rotation.x = -Math.PI / 2; rug.position.set(-0.2, 0.012, 0.5); rug.receiveShadow = true; this.scene.add(rug)
    const wallC = 0xf3ead9
    // north wall with window opening (window 4.8 x 2.3, sill y0.85)
    const north = new THREE.Group()
    north.add(box(1.6, H, 0.12, wallC, -3.2, H / 2, -D / 2), box(1.6, H, 0.12, wallC, 3.2, H / 2, -D / 2))
    north.add(box(4.8, 0.85, 0.12, wallC, 0, 0.425, -D / 2), box(4.8, H - 3.15, 0.12, wallC, 0, (H + 3.15) / 2, -D / 2))
    this.buildWindow(north, D)
    this.addWall(north, new THREE.Vector3(0, 0, -1))
    this.sky = this.skyPane.material as THREE.ShaderMaterial
    const south = new THREE.Group(); south.add(box(W, H, 0.12, wallC, 0, H / 2, D / 2))
    const art = box(1.1, 0.8, 0.05, 0x2c3a5e, -1.6, 2.1, D / 2 - 0.1); south.add(art)
    this.addWall(south, new THREE.Vector3(0, 0, 1))
    const west = new THREE.Group(); west.add(box(0.12, H, D, 0xeee2cc, -W / 2, H / 2, 0))
    this.addWall(west, new THREE.Vector3(-1, 0, 0))
    const east = new THREE.Group(); east.add(box(0.12, H, D, 0xeee2cc, W / 2, H / 2, 0))
    this.addWall(east, new THREE.Vector3(1, 0, 0))
    this.buildFurniture(); this.buildExtras()
    // lights
    this.hemi = new THREE.HemisphereLight(0xfff2dd, 0x8a97b5, 0.75); this.scene.add(this.hemi)
    this.sun = new THREE.DirectionalLight(0xffe3b3, 1.6)
    this.sun.position.set(2, 6, -8); this.sun.castShadow = true
    this.sun.shadow.mapSize.set(1024, 1024); this.scene.add(this.sun)
    this.lampLight = new THREE.PointLight(0xffc98a, 14, 9, 1.8); this.lampLight.position.set(3.35, 1.9, -0.9); this.scene.add(this.lampLight)
    this.deskLight = new THREE.PointLight(0xffd9a0, 7, 5, 1.8); this.deskLight.position.set(-3.15, 1.55, -2.6); this.scene.add(this.deskLight)
    this.scene.background = new THREE.Color(0x1b2745)
  }
  private buildWindow(north: THREE.Group, D: number) {
    // sky as a "video" plane: animated shader, not 3D scenery
    this.sky = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: { uTime: { value: 0 }, uHour: { value: this.hour }, uWeather: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform float uTime; uniform float uHour; uniform float uWeather;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        void main(){
          float day = smoothstep(5.5,8.0,uHour)*(1.0-smoothstep(17.0,19.5,uHour));
          float dusk = exp(-pow(uHour-18.2,2.0)/1.4)+exp(-pow(uHour-6.2,2.0)/1.2);
          vec3 night = mix(vec3(0.05,0.08,0.20), vec3(0.13,0.18,0.38), vUv.y);
          vec3 dayc  = mix(vec3(0.62,0.78,0.92), vec3(0.35,0.58,0.85), vUv.y);
          vec3 col = mix(night, dayc, day);
          col += vec3(0.95,0.45,0.25)*dusk*(1.0-vUv.y)*0.75;
          if(uWeather>0.5 && uWeather<1.5) col = mix(col, vec3(0.55,0.60,0.68), 0.55);
          // sea
          float sea = smoothstep(0.30,0.28,vUv.y);
          vec3 seaCol = mix(vec3(0.04,0.10,0.24), vec3(0.16,0.42,0.62), day);
          seaCol += vec3(0.9,0.5,0.3)*dusk*0.35;
          float glit = step(0.985, hash(floor(vec2(vUv.x*160.0, vUv.y*90.0))+floor(uTime*2.0)));
          col = mix(col, seaCol + glit*0.25, sea);
          // sun / moon
          float sunA = clamp((uHour-6.0)/12.0, 0.0, 1.0);
          vec2 sunP = vec2(mix(0.15,0.85,sunA), 0.35+sin(sunA*3.14159)*0.5);
          col += vec3(1.0,0.85,0.55)*smoothstep(0.09,0.05,distance(vUv*vec2(2.0,1.0),sunP*vec2(2.0,1.0)))*day;
          vec2 moonP = vec2(0.78,0.80);
          float moon = smoothstep(0.055,0.045,distance(vUv*vec2(2.0,1.0),moonP*vec2(2.0,1.0)));
          col += vec3(0.95,0.93,0.82)*moon*(1.0-day);
          // stars
          vec2 g = floor(vUv*vec2(90.0,50.0));
          float star = step(0.992, hash(g)) * (0.6+0.4*sin(uTime*2.0+hash(g+7.0)*20.0));
          col += vec3(star)*(1.0-day)*step(0.3,vUv.y)*(uWeather<0.5?1.0:0.15);
          // clouds (drifting soft bands)
          float cl = sin(vUv.x*9.0+uTime*0.05+sin(vUv.y*14.0)*1.2)*0.5+0.5;
          cl = smoothstep(0.72,0.95,cl)*step(0.35,vUv.y);
          float cloudAmt = uWeather<0.5?0.35:(uWeather<1.5?0.85:0.7);
          col = mix(col, mix(vec3(0.16,0.18,0.30), vec3(0.98,0.97,0.95), day), cl*cloudAmt*0.8);
          // rain / snow
          if(uWeather>1.5 && uWeather<2.5){
            vec2 rp = vec2(vUv.x*140.0 + vUv.y*30.0, vUv.y*22.0 + uTime*2.6);
            float rain = step(0.94, hash(vec2(floor(rp.x), floor(rp.y))));
            col += vec3(0.35)*rain;
          }
          if(uWeather>2.5){
            vec2 sp = vec2(vUv.x*70.0 + sin(uTime+vUv.y*9.0)*0.6, vUv.y*36.0 + uTime*0.55);
            float snow = step(0.965, hash(floor(sp)));
            col += vec3(0.7)*snow;
          }
          gl_FragColor = vec4(col, 1.0);
        }`,
    })
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 2.3), this.sky)
    pane.position.set(0, 2.0, -D / 2 - 0.02); north.add(pane); this.skyPane = pane
    // thin black rectangular sash
    const frame = 0x1a1a1e, t = 0.055, z = -D / 2 + 0.02
    north.add(box(4.9, t, t, frame, 0, 3.16, z), box(4.9, t, t, frame, 0, 0.84, z))
    north.add(box(t, 2.36, t, frame, -2.42, 2.0, z), box(t, 2.36, t, frame, 2.42, 2.0, z))
    north.add(box(t * 0.8, 2.3, t * 0.8, frame, -0.81, 2.0, z), box(t * 0.8, 2.3, t * 0.8, frame, 0.81, 2.0, z))
    north.add(box(4.8, t * 0.8, t * 0.8, frame, 0, 2.0, z))
    // swaying sheer curtains
    for (const sx of [-1, 1]) {
      const geo = new THREE.PlaneGeometry(0.95, 2.55, 20, 24)
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
        color: 0xfff6e8, transparent: true, opacity: 0.5, side: THREE.DoubleSide, roughness: 1,
      }))
      m.position.set(sx * 2.15, 2.0, -D / 2 + 0.22)
      north.add(m)
      this.curtains.push({ mesh: m, base: (geo.attributes.position.array as Float32Array).slice() })
      const drape = box(0.3, 2.6, 0.16, 0x5d7396, sx * 2.62, 2.0, -D / 2 + 0.18); north.add(drape)
    }
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 5.6), mat(0x1a1a1e))
    rod.rotation.z = Math.PI / 2; rod.position.set(0, 3.32, -D / 2 + 0.2); north.add(rod)
  }
  private buildFurniture() {
    const g = new THREE.Group(); this.scene.add(g)
    // desk + chair + lamp (left, by window)
    g.add(box(1.7, 0.08, 0.8, 0xa87f57, -2.55, 0.78, -2.75))
    for (const [x, z] of [[-3.3, -3.05], [-1.8, -3.05], [-3.3, -2.45], [-1.8, -2.45]]) g.add(box(0.07, 0.78, 0.07, 0x8a6844, x, 0.39, z))
    g.add(box(0.55, 0.06, 0.5, 0x7d9fbd, -2.55, 0.48, -1.95), box(0.55, 0.6, 0.06, 0x7d9fbd, -2.55, 0.85, -1.72))
    const book = box(0.42, 0.04, 0.3, 0xf5efdd, -2.55, 0.84, -2.7); book.rotation.y = 0.15; g.add(book)
    g.add(box(0.05, 0.5, 0.05, 0x333a4a, -3.2, 1.05, -2.85))
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.22, 24, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffb45e, emissiveIntensity: 0.9, side: THREE.DoubleSide }))
    shade.position.set(-3.2, 1.36, -2.85); g.add(shade)
    // sofa (right)
    const sofa = new THREE.Group(); sofa.position.set(2.6, 0, 0.85); sofa.rotation.y = -Math.PI / 2
    sofa.add(box(1.9, 0.42, 0.85, 0x93a9c4, 0, 0.32, 0), box(1.9, 0.75, 0.22, 0x849cba, 0, 0.72, -0.34))
    sofa.add(box(0.24, 0.55, 0.85, 0x849cba, -0.95, 0.55, 0), box(0.24, 0.55, 0.85, 0x849cba, 0.95, 0.55, 0))
    sofa.add(box(0.5, 0.14, 0.5, 0xf2e3c8, -0.45, 0.6, -0.1))
    g.add(sofa)
    // bed (right, by window)
    const bed = new THREE.Group(); bed.position.set(2.55, 0, -2.3)
    bed.add(box(1.5, 0.32, 2.2, 0xa87f57, 0, 0.2, 0), box(1.4, 0.22, 2.05, 0xf6f0e2, 0, 0.45, 0))
    bed.add(box(1.4, 0.14, 1.35, 0x7d9fbd, 0, 0.56, 0.32), box(0.85, 0.16, 0.5, 0xffffff, 0, 0.6, -0.72))
    bed.add(box(1.5, 0.85, 0.09, 0xa87f57, 0, 0.55, -1.12))
    g.add(bed)
    // bookshelf (west)
    const shelf = new THREE.Group(); shelf.position.set(-3.72, 0, 0.55); shelf.rotation.y = Math.PI / 2
    shelf.add(box(1.5, 1.9, 0.3, 0xa87f57, 0, 0.95, -0.05))
    const bookColors = [0xc46a5a, 0x7d9fbd, 0x8fbf9f, 0xe3c878, 0xb49ac9, 0xf2e3c8]
    for (let s = 0; s < 3; s++) for (let i = 0; i < 7; i++)
      shelf.add(box(0.13, 0.34 + (i % 3) * 0.05, 0.2, bookColors[(s * 7 + i) % 6], -0.6 + i * 0.19, 0.42 + s * 0.58, 0.06))
    g.add(shelf)
    // floor lamp
    g.add(box(0.05, 1.7, 0.05, 0x333a4a, 3.35, 0.85, -0.9))
    const fshade = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.34, 24, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xffe2b8, emissive: 0xffbe78, emissiveIntensity: 1.0, side: THREE.DoubleSide }))
    fshade.position.set(3.35, 1.85, -0.9); g.add(fshade)
  }
  private buildExtras() {
    const plant = new THREE.Group(); plant.position.set(-1.5, 0, -3.0)
    plant.add(new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.13, 0.3, 16), mat(0xc46a5a)))
    plant.children[0].position.y = 0.15
    for (let i = 0; i < 6; i++) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), mat(0x6fae7e))
      leaf.scale.set(0.55, 1.5, 0.55)
      leaf.position.set(Math.cos(i) * 0.13, 0.55 + (i % 2) * 0.12, Math.sin(i) * 0.13)
      leaf.rotation.z = Math.cos(i) * 0.5; plant.add(leaf)
    }
    const starlamp = new THREE.Group(); starlamp.position.set(1.4, 0, -3.05)
    const starMesh = new THREE.Mesh(
      new THREE.ExtrudeGeometry(roundedStarShape(0.3, 0.2), { depth: 0.14, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05 }),
      new THREE.MeshStandardMaterial({ color: 0xffe2a8, emissive: 0xffc45e, emissiveIntensity: 1.1 }))
    starMesh.position.y = 0.75; starlamp.add(starMesh, box(0.05, 0.55, 0.05, 0x333a4a, 0, 0.28, 0.07))
    const rug2 = new THREE.Mesh(new THREE.CircleGeometry(1.85, 40), mat(0x2c3a5e))
    rug2.rotation.x = -Math.PI / 2; rug2.position.set(-0.2, 0.02, 0.5)
    const shelf2 = new THREE.Group(); shelf2.position.set(3.7, 0, 2.2); shelf2.rotation.y = -Math.PI / 2
    shelf2.add(box(1.2, 1.6, 0.28, 0x8a6844, 0, 0.8, 0))
    for (const [id, o] of Object.entries({ plant, starlamp, rug: rug2, bookshelf2: shelf2 })) {
      o.visible = false; this.scene.add(o); this.extras[id] = o
    }
  }
  // ---------- byeol placeholder (GLB replaces it when present) ----------
  private buildByeol() {
    const p = this.placeholder
    const cream = mat(0xf7efdd, 1), skin = mat(0xffe9d6, 0.7)
    this.outfitMat = new THREE.MeshStandardMaterial({ color: 0x7d9fbd, roughness: 0.9 })
    this.shoeMat = new THREE.MeshStandardMaterial({ color: 0x9a6a4a, roughness: 0.6 })
    // star hair: rounded 5-point star, slightly drooping top point via rotation
    const hair = new THREE.Mesh(
      new THREE.ExtrudeGeometry(roundedStarShape(0.66, 0.46), { depth: 0.4, bevelEnabled: true, bevelSize: 0.17, bevelThickness: 0.17, curveSegments: 24 }), cream)
    hair.position.set(0, 1.32, -0.28); hair.rotation.z = 0.1; hair.castShadow = true; p.add(hair)
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.36, 32, 24), skin)
    face.position.set(0, 1.2, 0.1); face.scale.set(1, 0.92, 0.85); p.add(face)
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.095, 20, 16),
        new THREE.MeshStandardMaterial({ color: 0x1d3260, roughness: 0.15 }))
      eye.position.set(sx * 0.15, 1.22, 0.4); eye.scale.set(1, 1.25, 0.45); p.add(eye)
      const spark = new THREE.Mesh(new THREE.ExtrudeGeometry(roundedStarShape(0.032, 0.014), { depth: 0.01, bevelEnabled: false }),
        new THREE.MeshBasicMaterial({ color: 0xffffff }))
      spark.position.set(sx * 0.15 + 0.025, 1.27, 0.45); p.add(spark)
      const blush = new THREE.Mesh(new THREE.CircleGeometry(0.07, 16),
        new THREE.MeshBasicMaterial({ color: 0xf5a88f, transparent: true, opacity: 0.75 }))
      blush.position.set(sx * 0.26, 1.08, 0.39); p.add(blush)
    }
    const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 8), mat(0xc46a72))
    mouth.position.set(0, 1.05, 0.42); mouth.scale.set(1.3, 0.7, 0.5); p.add(mouth)
    // gold star hairpin (viewer's left = byeol's right)
    const pin = new THREE.Mesh(new THREE.ExtrudeGeometry(roundedStarShape(0.11, 0.065), { depth: 0.035, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015 }),
      new THREE.MeshStandardMaterial({ color: 0xe8c878, metalness: 0.55, roughness: 0.3 }))
    pin.position.set(-0.42, 1.52, 0.3); pin.rotation.z = 0.3; p.add(pin)
    // body: overalls + cream blouse
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.3, 8, 20), this.outfitMat)
    body.position.y = 0.62; body.castShadow = true; p.add(body)
    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.2, 20, 16), cream)
    chest.position.set(0, 0.88, 0.08); chest.scale.set(1.05, 0.8, 0.8); p.add(chest)
    for (const sx of [-1, 1]) {
      p.add(box(0.09, 0.3, 0.04, 0x7d9fbd, sx * 0.15, 0.82, 0.24))
      const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 16),
        new THREE.MeshStandardMaterial({ color: 0xe8c878, metalness: 0.5, roughness: 0.35 }))
      btn.rotation.x = Math.PI / 2; btn.position.set(sx * 0.15, 0.72, 0.28); p.add(btn)
    }
    const mkLimb = (x: number, y: number, r: number, len: number, m: THREE.Material) => {
      const pivot = new THREE.Group(); pivot.position.set(x, y, 0)
      const limb = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 14), m)
      limb.position.y = -len / 2 - r * 0.4; limb.castShadow = true; pivot.add(limb); p.add(pivot); return pivot
    }
    this.armL = mkLimb(-0.3, 0.84, 0.085, 0.26, cream); this.armR = mkLimb(0.3, 0.84, 0.085, 0.26, cream)
    this.armL.rotation.z = 0.35; this.armR.rotation.z = -0.35
    this.legL = mkLimb(-0.14, 0.42, 0.095, 0.2, skin); this.legR = mkLimb(0.14, 0.42, 0.095, 0.2, skin)
    for (const leg of [this.legL, this.legR]) {
      const shoe = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 12), this.shoeMat)
      shoe.position.set(0, -0.36, 0.05); shoe.scale.set(1, 0.62, 1.45); leg.add(shoe)
      const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.09, 14), cream)
      sock.position.y = -0.27; leg.add(sock)
    }
    // head items (dress-up)
    const cap = new THREE.Group()
    const capMesh = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.62, 24), mat(0x2c3a5e))
    capMesh.position.set(0.1, 1.95, 0); capMesh.rotation.z = -0.5; cap.add(capMesh)
    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 10), cream)
    pom.position.set(0.36, 1.78, 0); cap.add(pom); cap.visible = false; p.add(cap)
    const crown = new THREE.Group()
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.035, 10, 32), mat(0x8fbf9f))
    ring.rotation.x = Math.PI / 2.4; ring.position.y = 1.68; crown.add(ring)
    for (let i = 0; i < 8; i++) {
      const f = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), mat(i % 2 ? 0xffffff : 0xf5c8d8))
      const a = (i / 8) * Math.PI * 2
      f.position.set(Math.cos(a) * 0.4, 1.68 + Math.sin(a) * 0.14, Math.sin(a) * 0.3); crown.add(f)
    }
    crown.visible = false; p.add(crown)
    this.headItems = { nightcap: cap, flowercrown: crown }
    this.byeol.add(p)
    this.byeol.position.copy(SPOTS.rug.pos)
    this.byeol.scale.setScalar(1.08)
    this.scene.add(this.byeol)
    this.opts.onStatus(SPOTS.rug.place, this.mode)
  }
  private async tryLoadGlb() {
    try {
      const head = await fetch('models/byeol.glb', { method: 'HEAD' })
      if (!head.ok) return
      const gltf = await new GLTFLoader().loadAsync('models/byeol.glb')
      const model = gltf.scene
      const bb = new THREE.Box3().setFromObject(model)
      const h = bb.max.y - bb.min.y || 1
      model.scale.setScalar(1.65 / h)
      model.position.y = -bb.min.y * (1.65 / h)
      model.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; const mm = m.material as THREE.MeshStandardMaterial; if (mm && 'roughness' in mm) { mm.roughness = Math.max(mm.roughness, 0.55); mm.envMapIntensity = 0.7 } } })
      this.glb = new THREE.Group(); this.glb.add(model)
      this.placeholder.visible = false
      this.byeol.add(this.glb)
      if (gltf.animations.length) {
        this.mixer = new THREE.AnimationMixer(model)
        const clip = gltf.animations.find(a => /idle|walk/i.test(a.name)) ?? gltf.animations[0]
        this.mixer.clipAction(clip).play()
      }
    } catch { /* placeholder stays */ }
  }
  // ---------- interaction / loop ----------
  private bindDrag() {
    let dragging = false, lastX = 0
    const el = this.canvas
    el.style.touchAction = 'none'
    el.addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; el.setPointerCapture(e.pointerId) })
    el.addEventListener('pointermove', e => {
      if (!dragging) return
      // horizontal drag ONLY: azimuth rotates, elevation stays fixed
      this.targetAzimuth -= (e.clientX - lastX) * 0.005
      lastX = e.clientX
    })
    const end = () => { dragging = false }
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end)
    el.addEventListener('wheel', e => { this.radius = THREE.MathUtils.clamp(this.radius + e.deltaY * 0.01, 8, 14) }, { passive: true })
  }
  private resize() {
    const parent = this.canvas.parentElement; if (!parent) return
    const w = parent.clientWidth, h = parent.clientHeight
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix()
  }
  private goTo(spot: SpotName) { this.spot = spot; this.walking = true }
  private applyEnv() {
    const day = THREE.MathUtils.smoothstep(this.hour, 5.5, 8) * (1 - THREE.MathUtils.smoothstep(this.hour, 17, 19.5))
    if (this.sky) {
      this.sky.uniforms.uHour.value = this.hour
      this.sky.uniforms.uWeather.value = { clear: 0, cloudy: 1, rain: 2, snow: 3 }[this.weather]
    }
    this.sun.intensity = 0.15 + day * 1.7
    this.sun.color.setHSL(0.1, 0.75, 0.55 + day * 0.15)
    this.hemi.intensity = 0.32 + day * 0.55
    const lamp = (1 - day * 0.55) * this.lightLevel
    this.lampLight.intensity = 16 * lamp; this.deskLight.intensity = 8 * lamp
    this.scene.background = new THREE.Color().setHSL(0.62, 0.45, 0.08 + day * 0.35)
  }
  private loop = () => {
    if (this.disposed) return
    this.raf = requestAnimationFrame(this.loop)
    const dt = Math.min(this.clock.getDelta(), 0.05), t = this.clock.elapsedTime
    this.azimuth += (this.targetAzimuth - this.azimuth) * Math.min(1, dt * 7)
    const camPos = new THREE.Vector3(Math.sin(this.azimuth) * this.radius, 5.4, Math.cos(this.azimuth) * this.radius)
    this.camera.position.copy(camPos); this.camera.lookAt(0, 1.0, 0)
    // dollhouse walls: fade whichever wall is between camera and room
    const camDir = camPos.clone().setY(0).normalize()
    for (const w of this.walls) {
      const facing = w.dir.dot(camDir)
      const target = facing > 0.32 ? 0.05 : 1
      for (const m of w.mats) {
        const mm = m as THREE.MeshStandardMaterial
        mm.opacity += (target - mm.opacity) * Math.min(1, dt * 8)
        mm.depthWrite = mm.opacity > 0.5
      }
      w.group.visible = (w.mats[0] as THREE.MeshStandardMaterial).opacity > 0.03
    }
    if (this.sky) this.sky.uniforms.uTime.value = t
    for (const c of this.curtains) {
      const pos = c.mesh.geometry.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < pos.count; i++) {
        const x = c.base[i * 3], y = c.base[i * 3 + 1]
        const sway = Math.sin(y * 2.6 + t * 1.7 + x * 3) * 0.055 * (1.28 - (y + 1.275) / 2.55)
        pos.setZ(i, sway + Math.sin(x * 14) * 0.02)
      }
      pos.needsUpdate = true
    }
    this.updateByeol(dt, t)
    this.mixer?.update(dt)
    this.renderer.render(this.scene, this.camera)
    // speech bubble follows byeol, clamped by the caller
    const v = this.byeol.position.clone(); v.y += 2.45
    v.project(this.camera)
    const parent = this.canvas.parentElement!
    this.opts.onBubble((v.x * 0.5 + 0.5) * parent.clientWidth, (-v.y * 0.5 + 0.5) * parent.clientHeight)
  }
  private updateByeol(dt: number, t: number) {
    const target = SPOTS[this.spot]
    const pos = this.byeol.position
    const dest = target.pos.clone()
    if (this.mode === 'sleeping' && !this.walking) dest.y = 0.62
    if ((this.mode === 'studying' || this.mode === 'resting') && !this.walking) dest.y = 0.34
    const flat = new THREE.Vector3(dest.x - pos.x, 0, dest.z - pos.z)
    const dist = flat.length()
    if (this.walking && dist > 0.06) {
      const step = Math.min(dist, dt * 1.15)
      pos.add(flat.normalize().multiplyScalar(step))
      pos.y += (0 - pos.y) * dt * 6
      const want = Math.atan2(flat.x, flat.z)
      let diff = want - this.faceAngle
      while (diff > Math.PI) diff -= Math.PI * 2
      while (diff < -Math.PI) diff += Math.PI * 2
      this.faceAngle += diff * Math.min(1, dt * 8)
      this.placeholder.position.y = Math.abs(Math.sin(t * 9)) * 0.05
      this.legL.rotation.x = Math.sin(t * 9) * 0.55; this.legR.rotation.x = -Math.sin(t * 9) * 0.55
      this.armL.rotation.x = -Math.sin(t * 9) * 0.4; this.armR.rotation.x = Math.sin(t * 9) * 0.4
      this.byeol.rotation.x = 0
    } else {
      if (this.walking) { this.walking = false; this.opts.onStatus(target.place, this.mode) }
      pos.y += (dest.y - pos.y) * Math.min(1, dt * 4)
      let diff = target.face - this.faceAngle
      while (diff > Math.PI) diff -= Math.PI * 2
      while (diff < -Math.PI) diff += Math.PI * 2
      this.faceAngle += diff * Math.min(1, dt * 4)
      const breathe = Math.sin(t * 1.8) * 0.015
      this.placeholder.position.y = breathe
      const sitting = this.mode === 'studying' || this.mode === 'resting'
      this.legL.rotation.x = sitting ? -1.25 : 0; this.legR.rotation.x = sitting ? -1.25 : 0
      this.armL.rotation.x = this.mode === 'studying' ? -0.85 + Math.sin(t * 2.2) * 0.08 : 0
      this.armR.rotation.x = this.mode === 'studying' ? -0.85 + Math.cos(t * 2.2) * 0.08 : 0
      this.byeol.rotation.x += ((this.mode === 'sleeping' ? -Math.PI / 2.15 : 0) - this.byeol.rotation.x) * Math.min(1, dt * 3)
      if (this.mode === 'idle') {
        this.wanderTimer -= dt
        if (this.wanderTimer <= 0) {
          this.wanderTimer = 8 + Math.random() * 7
          const names: SpotName[] = ['window', 'rug', 'shelf', 'sofa']
          this.goTo(names[Math.floor(Math.random() * names.length)])
        }
      }
    }
    this.byeol.rotation.y = this.faceAngle
  }
}
