import { useEffect, useRef } from 'react'

const VERTEX = `attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`

const FRAGMENT = `precision mediump float;
uniform vec2 res;
uniform float time;
uniform float fade;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){
  vec2 i=floor(p);vec2 f=fract(p);vec2 u=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),u.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),u.x),u.y);
}
float fbm(vec2 p){
  float v=0.;float amp=.5;
  for(int k=0;k<5;k++){v+=amp*noise(p);p=p*2.03+vec2(1.7,9.2);amp*=.5;}
  return v;
}
void main(){
  vec2 uv=gl_FragCoord.xy/res;
  vec2 p=uv*vec2(res.x/res.y,1.)*2.;
  float s=time*.035;
  vec2 q=vec2(fbm(p+vec2(0.,s)),fbm(p+vec2(5.2,1.3)-s));
  float f=fbm(p+1.8*q+vec2(s,-s*.6));
  vec3 orange=vec3(1.,.42,.17);
  vec3 blue=vec3(.23,.51,1.);
  vec3 col=mix(orange,blue,smoothstep(.3,.7,q.x))*smoothstep(.3,.9,f);
  gl_FragColor=vec4(col*.85*fade,fade);
}`

// Half resolution and 30 fps keep the GPU cost low; the noise is soft enough that the upscale does not show.
const SCALE = 0.5
const FRAME_MS = 1000 / 30
const FADE_MS = 1200

const compile = (gl: WebGLRenderingContext, type: number, source: string) => {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null
}

const start = (canvas: HTMLCanvasElement) => {
  const gl = canvas.getContext('webgl', { antialias: false, depth: false, powerPreference: 'low-power' })
  if (!gl) return null
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX)
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT)
  const program = gl.createProgram()
  if (!vertex || !fragment || !program) return null
  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const position = gl.getAttribLocation(program, 'a')
  gl.enableVertexAttribArray(position)
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
  const res = gl.getUniformLocation(program, 'res')
  const time = gl.getUniformLocation(program, 'time')
  const fade = gl.getUniformLocation(program, 'fade')

  // A fixed offset into the noise, so the first frame already looks settled.
  const origin = performance.now() - 40_000
  const born = performance.now()
  const draw = (now: number) => {
    const width = Math.max(1, Math.round(canvas.clientWidth * SCALE))
    const height = Math.max(1, Math.round(canvas.clientHeight * SCALE))
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      gl.viewport(0, 0, width, height)
    }
    gl.uniform2f(res, width, height)
    gl.uniform1f(time, (now - origin) / 1000)
    gl.uniform1f(fade, Math.min(1, (now - born) / FADE_MS))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  return { gl, draw }
}

// The canvas is the hero's one ground layer: its CSS background is the still picture, and the shader fades in over it.
export const HeroGround = ({
  paused,
  onRunningChange
}: {
  paused: boolean
  onRunningChange: (running: boolean) => void
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pausedRef = useRef(paused)
  const resumeRef = useRef<() => void>(() => {})

  useEffect(() => {
    pausedRef.current = paused
    if (!paused) resumeRef.current()
  }, [paused])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce), (max-width: 639px)')
    if (still.matches) return

    let shader: ReturnType<typeof start> = null
    let frame = 0
    let last = 0
    let visible = true
    let stopped = false

    const loop = (now: number) => {
      frame = 0
      if (stopped || pausedRef.current || !shader || !visible || document.hidden) return
      if (now - last >= FRAME_MS) {
        last = now
        shader.draw(now)
      }
      frame = requestAnimationFrame(loop)
    }
    const resume = () => {
      if (!frame) frame = requestAnimationFrame(loop)
    }
    resumeRef.current = resume

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false
      resume()
    })
    const onVisibility = () => resume()
    const onMotion = () => {
      if (!still.matches) return
      stopped = true
      shader?.gl.clear(shader.gl.COLOR_BUFFER_BIT)
      onRunningChange(false)
    }

    // Started after the page has loaded and painted, so the shader never competes with the first paint.
    const boot = () => {
      if (stopped) return
      shader = start(canvas)
      if (!shader) return
      shader.draw(performance.now())
      onRunningChange(true)
      observer.observe(canvas)
      document.addEventListener('visibilitychange', onVisibility)
      still.addEventListener('change', onMotion)
      resume()
    }
    let timer = 0
    const idle = () => {
      timer = window.setTimeout(boot, 300)
    }
    if (document.readyState === 'complete') idle()
    else window.addEventListener('load', idle, { once: true })

    return () => {
      stopped = true
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      observer.disconnect()
      window.removeEventListener('load', idle)
      document.removeEventListener('visibilitychange', onVisibility)
      still.removeEventListener('change', onMotion)
    }
  }, [onRunningChange])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden='true'
      className='hero-ground pointer-events-none absolute inset-x-0 bottom-0 z-0 h-[62%] w-full'
    />
  )
}
