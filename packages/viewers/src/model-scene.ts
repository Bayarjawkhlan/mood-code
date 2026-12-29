import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import {
  AmbientLight,
  AnimationMixer,
  Box3,
  Color,
  DirectionalLight,
  GridHelper,
  Group,
  HemisphereLight,
  LoadingManager,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  Scene,
  Timer,
  Vector3,
  WebGLRenderer
} from 'three'
import type { AnimationClip, Material, Object3D } from 'three'
import type { ModelFormat } from './types'

export type ModelStats = { triangles: number; size: [number, number, number]; animations: number }

type Loaded = { object: Object3D; clips: ReadonlyArray<AnimationClip> }

const PLAIN_COLOR = 0xb8bcc4

const FIELD_OF_VIEW = 40

const plainMaterial = () => new MeshStandardMaterial({ color: PLAIN_COLOR, roughness: 0.65, metalness: 0.05 })

// A model may name its parts by any address. Only what lies where the model does is loaded.
export const besideModel = (model: string) => {
  const { protocol, host } = new URL(model)
  return (address: string) => {
    const part = new URL(address, model)
    const isInside = part.protocol === 'data:' || part.protocol === 'blob:'
    return isInside || (part.protocol === protocol && part.host === host) ? address : 'data:,'
  }
}

const loadModel = async (url: string, format: ModelFormat): Promise<Loaded> => {
  switch (format) {
    case 'glb':
    case 'gltf': {
      const { scene, animations } = await new GLTFLoader(
        new LoadingManager().setURLModifier(besideModel(url))
      ).loadAsync(url)
      return { object: scene, clips: animations }
    }
    case 'stl': {
      const geometry = await new STLLoader().loadAsync(url)
      // Many programs write empty normals, which would draw every side in one colour.
      geometry.computeVertexNormals()
      const mesh = new Mesh(geometry, plainMaterial())
      // Files for 3D printing have Z pointing up.
      mesh.rotation.x = -Math.PI / 2
      return { object: new Group().add(mesh), clips: [] }
    }
    case 'obj': {
      const object = await new OBJLoader().loadAsync(url)
      object.traverse((child) => {
        if (child instanceof Mesh) child.material = plainMaterial()
      })
      return { object, clips: [] }
    }
  }
}

const materialsOf = (mesh: Mesh): Array<Material> => (Array.isArray(mesh.material) ? mesh.material : [mesh.material])

const forEachMesh = (object: Object3D, visit: (mesh: Mesh) => void) =>
  object.traverse((child) => {
    if (child instanceof Mesh) visit(child)
  })

const dispose = (object: Object3D) =>
  forEachMesh(object, (mesh) => {
    mesh.geometry.dispose()
    for (const material of materialsOf(mesh)) {
      for (const value of Object.values(material)) if (value?.isTexture === true) value.dispose()
      material.dispose()
    }
  })

const trianglesIn = (object: Object3D) => {
  let count = 0
  forEachMesh(object, ({ geometry }) => {
    count += (geometry.index?.count ?? geometry.getAttribute('position')?.count ?? 0) / 3
  })
  return Math.round(count)
}

const createStage = (canvas: HTMLCanvasElement) => {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false })
  renderer.toneMapping = NeutralToneMapping
  const scene = new Scene()
  const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.01, 1000)
  const sun = new DirectionalLight(0xffffff, 1.9)
  sun.position.set(3, 5, 4)
  const back = new DirectionalLight(0xffffff, 0.5)
  back.position.set(-4, 2, -3)
  scene.add(new HemisphereLight(0xffffff, 0x8a8f99, 0.8), new AmbientLight(0xffffff, 0.25), sun, back)
  return { renderer, scene, camera }
}

const boundsOf = (object: Object3D) => {
  const box = new Box3().setFromObject(object)
  if (box.isEmpty()) throw new Error('The file has no geometry.')
  const size = box.getSize(new Vector3())
  return { box, size, center: box.getCenter(new Vector3()), radius: Math.max(size.length() / 2, 1e-6) }
}

const placeCamera = (camera: PerspectiveCamera, center: Vector3, radius: number) => {
  const tall = (camera.fov * Math.PI) / 360
  const half = Math.min(tall, Math.atan(Math.tan(tall) * camera.aspect))
  const distance = (radius / Math.sin(half)) * 1.1
  camera.position.copy(center).add(new Vector3(1, 0.7, 1.3).normalize().multiplyScalar(distance))
  camera.near = distance / 1000
  camera.far = distance * 100
  camera.lookAt(center)
  camera.updateProjectionMatrix()
}

export type ModelScene = ReturnType<typeof createModelScene>

// It makes its own canvas: a canvas whose context was given back never gets another one.
export const createModelScene = (host: HTMLElement, onPlayingEnd: () => void) => {
  const canvas = document.createElement('canvas')
  canvas.className = 'mv-canvas'
  const { renderer, scene, camera } = createStage(canvas)
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = true
  controls.dampingFactor = 0.12
  const timer = new Timer()
  host.prepend(canvas)

  let model: Object3D | null = null
  let bounds: ReturnType<typeof boundsOf> | null = null
  let mixer: AnimationMixer | null = null
  let grid: GridHelper | null = null
  let isPlaying = false
  let isWireframe = false
  let hasGrid = true
  let gridColor = '#808080'
  let frame = 0
  let loads = 0
  let isGone = false
  let hasMoved = false

  const draw = () => {
    frame = 0
    if (isGone) return
    timer.update()
    if (isPlaying) mixer?.update(timer.getDelta())
    const isMoving = controls.update()
    renderer.render(scene, camera)
    // Nothing is drawn while nothing moves, so an open model costs no power.
    if (isPlaying || isMoving) requestDraw()
  }
  const requestDraw = () => {
    if (frame === 0 && !isGone) frame = requestAnimationFrame(draw)
  }
  controls.addEventListener('change', requestDraw)
  controls.addEventListener('start', () => {
    hasMoved = true
  })

  const placeGrid = () => {
    if (grid) {
      scene.remove(grid)
      grid.dispose()
      grid = null
    }
    if (!hasGrid || !bounds) return
    const step = 10 ** Math.ceil(Math.log10(bounds.radius / 5))
    const cells = Math.min(Math.max(Math.ceil((bounds.radius * 4) / step / 2) * 2, 4), 200)
    const color = new Color(gridColor)
    grid = new GridHelper(step * cells, cells, color, color)
    for (const material of [grid.material].flat()) {
      material.transparent = true
      material.opacity = 0.35
    }
    grid.position.set(bounds.center.x, bounds.box.min.y, bounds.center.z)
    scene.add(grid)
  }

  const applyWireframe = () => {
    if (!model) return
    forEachMesh(model, (mesh) => {
      for (const material of materialsOf(mesh)) if ('wireframe' in material) material.wireframe = isWireframe
    })
  }

  const reset = () => {
    if (!bounds) return
    hasMoved = false
    placeCamera(camera, bounds.center, bounds.radius)
    controls.target.copy(bounds.center)
    controls.update()
    requestDraw()
  }

  const load = async (url: string, format: ModelFormat): Promise<ModelStats | null> => {
    const ticket = ++loads
    const { object, clips } = await loadModel(url, format)
    if (isGone || ticket !== loads) {
      dispose(object)
      return null
    }
    const next = boundsOf(object)
    const isFirst = model === null
    if (model) {
      scene.remove(model)
      dispose(model)
    }
    model = object
    bounds = next
    scene.add(object)
    mixer = clips.length > 0 ? new AnimationMixer(object) : null
    for (const clip of clips) mixer?.clipAction(clip).play()
    if (!mixer && isPlaying) {
      isPlaying = false
      onPlayingEnd()
    }
    applyWireframe()
    placeGrid()
    // A file that changed while it is open keeps the view the person chose.
    if (isFirst) reset()
    else requestDraw()
    const { x, y, z } = next.size
    return { triangles: trianglesIn(object), size: [x, y, z], animations: clips.length }
  }

  return {
    load,
    reset,
    resize: (width: number, height: number) => {
      if (width === 0 || height === 0) return
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      // The file can load before the first size is known, and a pane can be made narrower.
      if (!hasMoved) reset()
      requestDraw()
    },
    setPlaying: (next: boolean) => {
      isPlaying = next
      timer.update()
      requestDraw()
    },
    setWireframe: (next: boolean) => {
      isWireframe = next
      applyWireframe()
      requestDraw()
    },
    setGrid: (next: boolean, color: string) => {
      hasGrid = next
      gridColor = color
      placeGrid()
      requestDraw()
    },
    dispose: () => {
      isGone = true
      cancelAnimationFrame(frame)
      controls.dispose()
      if (model) dispose(model)
      grid?.dispose()
      renderer.dispose()
      // A web view keeps few WebGL contexts, and waits long before it frees one on its own.
      renderer.forceContextLoss()
      canvas.remove()
    }
  }
}

let stills: Promise<unknown> = Promise.resolve()

const drawStill = async (url: string, format: ModelFormat, width: number, height: number) => {
  const { object } = await loadModel(url, format)
  const canvas = document.createElement('canvas')
  const { renderer, scene, camera } = createStage(canvas)
  try {
    const { center, radius } = boundsOf(object)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    placeCamera(camera, center, radius)
    scene.add(object)
    renderer.render(scene, camera)
    return canvas.toDataURL('image/png')
  } finally {
    dispose(object)
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

// One after another, so a thread full of models never holds more than one extra WebGL context.
export const modelStill = (url: string, format: ModelFormat, width: number, height: number): Promise<string> => {
  const still = stills.then(() => drawStill(url, format, width, height))
  stills = still.catch(() => undefined)
  return still
}
