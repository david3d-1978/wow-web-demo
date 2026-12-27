import * as T from '/three/three.module.js';
import { blending } from '../rendering/materials.js';

// Render billboard quads in batches per BLP texture, blend mode and atlas layout.
export function batch(scene, texture, e, capacity, maps) {
  // Add and NoAlphaAdd accumulate directly in the display buffer. Keep the
  // linear BLP contribution: sRGB-encoding every faint layer before addition
  // makes overlapping smoke and flame cores clip to white.
  const additive = e.blend === 3 || e.blend === 4;
  const g = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(2, 2));
  const attributes = { center: 3, tint: 4, params: 4, trail: 4 };
  if (e.layers) attributes.scroll = 4;
  if (e.plane) attributes.planeX = attributes.planeY = 3;
  attributes.cutoff = 1;
  for (const [key, n] of Object.entries(attributes))
    g.setAttribute(
      key,
      new T.InstancedBufferAttribute(new Float32Array(capacity * n), n).setUsage(T.DynamicDrawUsage),
    );
  const mat = new T.ShaderMaterial({
    uniforms: { sheet: { value: texture }, grid: { value: new T.Vector2(e.grid[1], e.grid[0]) } },
    defines: {
      ...(e.layers ? { MULTI: 1, THIRD_RGB: Number(e.thirdRGB) } : {}),
      ...(e.plane ? { PLANE_PARTICLE: 1 } : {}),
    },
    side: e.plane ? T.DoubleSide : T.FrontSide,
    forceSinglePass: true,
    depthWrite: e.blend <= 1,
    transparent: true,
    ...blending(e.blend),
    vertexShader: `
    attribute vec3 center;attribute vec4 trail,tint,params;
    varying vec2 tex;varying vec4 rgba;uniform vec2 grid;
    attribute float cutoff; varying float alphaTest;
    #ifdef PLANE_PARTICLE
    attribute vec3 planeX,planeY;
    #endif
    #ifdef MULTI
    attribute vec4 scroll;
    uniform vec2 repeatUV;
    varying vec4 layerUV;
    #endif
    void main(){
     vec4 p=viewMatrix*vec4(center,1.);
     float s=sin(params.z),c=cos(params.z);
     vec3 tail=mat3(viewMatrix)*trail.xyz;
     if(trail.w>0.5 && dot(tail.xy,tail.xy)>.0001){
       p.xyz-=tail*uv.x;
       // +U points opposite velocity. Keep the perpendicular consistent
       // with that axis, otherwise front-face culling removes the trail.
       vec2 axis=normalize(tail.xy)*params.xy;
       p.xy+=vec2(axis.y,-axis.x)*position.y;
     }else if(trail.w>0.5) p.xy+=position.xy*params.xy*.05;
     #ifdef PLANE_PARTICLE
     else {
       vec2 q=mat2(c,s,-s,c)*(position.xy*params.xy);
       p.xyz+=mat3(viewMatrix)*(planeX*q.x+planeY*q.y);
     }
     #else
     else if(trail.w<-.5 && dot(tail.xy,tail.xy)>1.e-12){
       vec3 axis=normalize(tail);
       p.xyz-=axis*position.x*params.x;
       p.xy+=vec2(axis.y,-axis.x)*position.y*params.y;
     }else p.xy+=mat2(c,s,-s,c)*(position.xy*params.xy);
     #endif
     tex=(vec2(uv.x,1.-uv.y)+vec2(mod(params.w,grid.x),floor(params.w/grid.x)))/grid;
     #ifdef MULTI
     layerUV=vec2(uv.x,1.-uv.y).xyxy*repeatUV.xxyy+scroll;
     #endif
     rgba=tint;
     alphaTest=cutoff;
     gl_Position=projectionMatrix*p;
    }`,
    fragmentShader: `
    uniform sampler2D sheet;varying vec2 tex;varying vec4 rgba;
    varying float alphaTest;
    #ifdef MULTI
    uniform sampler2D layer1,layer2;
    varying vec4 layerUV;
    #endif
    void main(){
     gl_FragColor=texture2D(sheet,tex)*rgba;
     #ifdef MULTI
     gl_FragColor*=texture2D(layer1,layerUV.xy);
     vec4 third=texture2D(layer2,layerUV.zw);
     gl_FragColor.a*=third.a;
     #if THIRD_RGB
     gl_FragColor.rgb*=third.rgb;
     #endif
     #endif
     if(gl_FragColor.a<alphaTest) discard;
     ${additive ? '' : '#include <colorspace_fragment>'}
    }`,
  });
  if (e.layers) {
    mat.uniforms.layer1 = { value: maps[e.layers[0].texture] };
    mat.uniforms.layer2 = { value: maps[e.layers[1].texture] };
    mat.uniforms.repeatUV = { value: new T.Vector2(...e.uvScale) };
  }
  const mesh = new T.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = (e.priority ?? 0) * 10 + (e.blend === 4 ? 4 : 3);
  scene.add(mesh);
  return mesh;
}
