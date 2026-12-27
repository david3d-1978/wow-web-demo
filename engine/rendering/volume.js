import * as T from '/three/three.module.js';

// Sixteen quadratic eye-depth slices, packed into a 4 x 4 atlas. No
// floating-point framebuffer requirement or full-resolution depth copy.
const width = 80,
  height = 48,
  resolution = 384;
const common = `
  uniform sampler2D field;
  uniform vec2 cells;
  uniform float reach;
  vec2 tile(float z){return vec2(mod(z,4.),floor(z*.25));}
  vec2 coord(vec2 p,float z){
    return (tile(clamp(z,0.,15.))+clamp(p,.5/cells,1.-.5/cells))*.25;
  }
  float depthAt(float z){return reach*z*z/256.;}
  void main(){
    vec2 cell=gl_FragCoord.xy/cells;
    float z=floor(cell.x)+4.*floor(cell.y);
    vec2 p=fract(cell);
`;

const inject =
  `
  uniform sampler2D terrain;
  uniform mat4 lightClip;
  uniform mat3 viewToWorld;
  uniform vec2 tangent;
  uniform vec3 eye;
  uniform vec4 layer;
  uniform vec2 light;
  float visibility(vec3 point){
    vec3 uv=(lightClip*vec4(point,1.)).xyz*.5+.5;
    float edge=max(max(abs(uv.x-.5),abs(uv.y-.5)),abs(uv.z-.5));
    if(edge>=.5 || light.x<.001)return 1.;
    float sum=0.;
    for(int i=0;i<4;i++){
      vec2 offset=vec2(float(i%2),float(i/2))-.5;
      float d=texture2D(terrain,uv.xy+offset/384.).r;
      sum+=smoothstep(-.0015,.0015,d-uv.z+.001);
    }
    return mix(1.,sum*.25,light.x*(1.-smoothstep(.39,.5,edge)));
  }
` +
  common +
  `
    vec3 ray=viewToWorld*vec3((p*2.-1.)*tangent,-1.);
    float a=depthAt(z), b=depthAt(z+1.);
    float extinction=0., direct=0.;
    for(int i=0;i<3;i++){
      float d=mix(a,b,(float(i)+.5)/3.);
      vec3 point=eye+ray*d;
      float low=exp(-max(0.,(point.z-layer.x)*layer.y));
      float density=mix(layer.w,layer.z,low)*light.y;
      extinction+=density;
      direct+=density*visibility(point);
    }
    float lit=direct/max(.000001,extinction);
    float tau=extinction*(b-a)*length(ray)/3.;
    // R direct radiance, G total, B local scattering probability, A opacity.
    gl_FragColor=vec4(lit,lit,1.-exp(-extinction*8.),1.-exp(-tau));
  }
`;

// Two iterations of discrete, isotropic transport across six neighbors.
// Keep direct radiance separate so it is never added to itself.
const diffuse =
  common +
  `
  vec2 h=1./cells;
  vec4 v=texture2D(field,coord(p,z));
  float incident=texture2D(field,coord(p+vec2(h.x,0.),z)).g
    +texture2D(field,coord(p-vec2(h.x,0.),z)).g
    +texture2D(field,coord(p+vec2(0.,h.y),z)).g
    +texture2D(field,coord(p-vec2(0.,h.y),z)).g
    +texture2D(field,coord(p,z-1.)).g+texture2D(field,coord(p,z+1.)).g;
  v.g=mix(v.r,incident/6.,v.b*.82);
  gl_FragColor=v;
}`;

// Front-to-back Beer-Lambert integration. Keep the channels independent of
// environment color so animated daylight does not invalidate the atlas.
const integrate =
  common +
  `
  float transmit=1.;
  vec3 sum=vec3(0.);
  for(int i=0;i<16;i++){
    if(float(i)>z)break;
    vec4 v=texture2D(field,coord(p,float(i)));
    float bounce=v.g*v.b*.82;
    sum+=transmit*v.a*vec3(v.r*(1.-v.b*.82),bounce,1.);
    transmit*=1.-v.a;
  }
  gl_FragColor=vec4(sum,1.);
}`;

const uniform = (value) => ({ value });
export function fogVolume(scene, renderer) {
  const targets = [0, 1].map(() => new T.WebGLRenderTarget(width * 4, height * 4, { depthBuffer: false }));
  const shadow = new T.WebGLRenderTarget(resolution, resolution, {
    depthTexture: new T.DepthTexture(resolution, resolution, T.UnsignedIntType),
  });
  const sun = new T.OrthographicCamera(-105, 105, 105, -105, 0.5, 360);
  sun.up.set(0, 0, 1);
  const casters = new T.Scene(),
    proxies = [],
    opaque = new T.MeshBasicMaterial({ side: T.DoubleSide, colorWrite: false });
  const center = new T.Vector3(Infinity, 0, 0),
    direction = new T.Vector3(),
    sphere = new T.Sphere();
  const frustum = new T.Frustum(),
    lastView = new T.Matrix4(),
    size = new T.Vector2();
  const uniforms = {
    field: uniform(null),
    cells: uniform(new T.Vector2(width, height)),
    reach: uniform(0),
    terrain: uniform(null),
    lightClip: uniform(new T.Matrix4()),
    viewToWorld: uniform(new T.Matrix3()),
    tangent: uniform(new T.Vector2()),
    eye: uniform(new T.Vector3()),
    layer: uniform(new T.Vector4()),
    light: uniform(new T.Vector2()),
  };
  const shaders = [inject, diffuse, integrate].map(
    (fragmentShader) =>
      new T.ShaderMaterial({
        uniforms,
        depthTest: false,
        depthWrite: false,
        vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader,
      }),
  );
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), shaders[0]),
    ortho = new T.Camera();
  quad.frustumCulled = false;
  let refreshed = -Infinity,
    passes = 0,
    count = 0,
    triangles = 0;
  function capture(camera, dir, now) {
    center.copy(camera.position);
    direction.copy(dir);
    refreshed = now;
    sun.position.copy(center).addScaledVector(dir, 180);
    sun.lookAt(center);
    sun.updateMatrixWorld();
    const matrix = uniforms.lightClip.value.multiplyMatrices(sun.projectionMatrix, sun.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix);
    count = triangles = 0;
    scene.traverseVisible((obj) => {
      if (!obj.isMesh || !obj.userData.airCaster || count >= 128) return;
      const g = obj.geometry;
      const n = (g.index?.count ?? g.attributes.position.count) / 3;
      if (triangles + n > 480000) return;
      if (!g.boundingSphere) g.computeBoundingSphere();
      obj.updateWorldMatrix(true, false);
      sphere.copy(g.boundingSphere).applyMatrix4(obj.matrixWorld);
      if (!frustum.intersectsSphere(sphere)) return;
      let proxy = proxies[count];
      if (!proxy) {
        proxy = new T.Mesh(g, opaque);
        proxy.matrixAutoUpdate = false;
        proxies.push(proxy);
      }
      proxy.geometry = g;
      proxy.matrix.copy(obj.matrixWorld);
      proxy.matrixWorldNeedsUpdate = true;
      casters.add(proxy);
      count++;
      triangles += n;
    });
    renderer.setRenderTarget(shadow);
    renderer.render(casters, sun);
    casters.clear();
    for (const proxy of proxies) proxy.geometry = null;
    uniforms.terrain.value = shadow.depthTexture;
  }
  function update(camera, u, air, now, cloud, range, extra) {
    const dir = u.sunDir.value;
    const sunGain = T.MathUtils.smoothstep(dir.z, 0.02, 0.25) * u.daylight.value * (1 - 0.72 * cloud);
    const reach = Math.min(220, Math.max(30, range));
    const scale = 1 + cloud * 0.6 + extra * 2.7;
    const layer = air.airLayer.value;
    camera.updateMatrixWorld();
    const move = center.distanceToSquared(camera.position);
    const refresh =
      sunGain > 0.002 &&
      (now - refreshed > 1600 || ((move > 36 || direction.dot(dir) < 0.9995) && now - refreshed >= 180));
    const tan = 1 / camera.projectionMatrix.elements[5];
    const light = uniforms.light.value;
    const redraw =
      refresh ||
      !lastView.equals(camera.matrixWorld) ||
      tan !== uniforms.tangent.value.y ||
      tan * camera.aspect !== uniforms.tangent.value.x ||
      Math.abs(reach - uniforms.reach.value) > 0.5 ||
      !uniforms.layer.value.equals(layer) ||
      Math.abs(light.x - sunGain) > 0.004 ||
      Math.abs(light.y - scale) > 0.006;
    const previous = renderer.getRenderTarget();
    if (redraw)
      try {
        if (refresh) capture(camera, dir, now);
        lastView.copy(camera.matrixWorld);
        uniforms.viewToWorld.value.setFromMatrix4(camera.matrixWorld);
        uniforms.tangent.value.set(tan * camera.aspect, tan);
        uniforms.eye.value.copy(camera.position);
        uniforms.layer.value.copy(layer);
        uniforms.reach.value = reach;
        light.set(sunGain, scale);
        let slot = 0;
        for (const pass of [0, 1, 1, 2]) {
          quad.material = shaders[pass];
          uniforms.field.value = pass ? targets[1 - slot].texture : null;
          renderer.setRenderTarget(targets[slot]);
          renderer.render(quad, ortho);
          slot = 1 - slot;
        }
        passes++;
      } finally {
        renderer.setRenderTarget(previous);
      }
    renderer.getDrawingBufferSize(size);
    air.airGrid.value.set(1 / size.x, 1 / size.y, uniforms.reach.value, sunGain);
    air.airVolume.value = targets[1].texture;
  }
  function dispose() {
    shadow.dispose();
    targets.forEach((t) => t.dispose());
    shaders.forEach((s) => s.dispose());
    opaque.dispose();
    quad.geometry.dispose();
    proxies.length = 0;
  }
  return {
    update,
    dispose,
    get state() {
      return { count, triangles, passes };
    },
  };
}
