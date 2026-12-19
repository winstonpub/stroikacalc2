import * as THREE from "three";

type Finish = "castConcrete" | "brick" | "wallpaper" | "tile" | "laminate" | "concrete";

// Dimensions of a texture repeat in metres. Four 600 mm tiles per side or twelve rows of planks.
const repeatSize = { brick: [2.08,1.2], castConcrete: [3.2,3.2], wallpaper: [1.06, 1.28], tile: [2.4, 2.4], laminate: [2.4, 2.4], concrete: [2.4, 2.4] };

export function makeMap(kind: Finish) {
  const size = kind === "wallpaper" ? 512 : 1024;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  let seed = 32459;
  const rand = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  ctx.fillStyle = "#ececec";
  ctx.fillRect(0, 0, size, size);
  // Layer interpolated noise at several frequencies. No per-frame generation.
  for (let n = 4; n <= size; n *= 2) {
    const layer = document.createElement("canvas");
    const width = kind === "laminate" ? Math.max(2, n >> 4) : n;
    layer.width = width;
    layer.height = n;
    const c = layer.getContext("2d")!;
    const pixels = c.createImageData(width,n);
    for (let i=0; i<pixels.data.length; i+=4) {
      pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = rand()*255;
      pixels.data[i+3] = 255;
    }
    c.putImageData(pixels,0,0);
    ctx.globalAlpha = kind === "wallpaper" ? 0.045 : kind === "laminate" ? 0.16 : 0.11;
    if (kind === "castConcrete" || kind === "wallpaper" || kind === "brick") {
      // Interpolate across wrapped edge pixels so large walls have no panel boundaries.
      const padded = document.createElement("canvas");
      padded.width=width+2;
      padded.height=n+2;
      const pad=padded.getContext("2d")!;
      for(let x=-1;x<=1;x++) for(let y=-1;y<=1;y++) pad.drawImage(layer,1+x*width,1+y*n);
      ctx.drawImage(padded,1,1,width,n,0,0,size,size);
    } else ctx.drawImage(layer,0,0,size,size);
  }
  ctx.globalAlpha = 1;
  if (kind === "wallpaper") {
    // Linen yarns of uneven thickness with a fine cross weave.
    for(let i=0;i<size;i++) {
      ctx.fillStyle="rgba(52,52,52,"+(rand()*.21)+")";
      ctx.fillRect(i,0,1,size);
      ctx.fillStyle="rgba(255,255,255,"+(rand()*.32)+")";
      ctx.fillRect(0,i,size,1);
    }
    for(let i=0;i<3200;i++) {
      ctx.fillStyle=rand()<.5?"rgba(255,255,255,.25)":"rgba(40,40,40,.12)";
      ctx.fillRect(rand()*size,rand()*size,1,3+rand()*22);
    }
  } else {
    const image = ctx.getImageData(0,0,size,size);
    const data = image.data;
    const src = data.slice();
    const tones = Array.from({length:24},()=>rand()*30-15);
    const clay=kind==="brick" ? Array.from({length:128},()=>rand()*45-22) : [];
    for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
      const i = (y*size+x)*4;
      const u=x/size, v=y/size;
      let value = src[i];
      if(kind==="brick") {
        // Eight stretcher modules by sixteen courses, with 10 mm recessed joints.
        const row=y>>6, sx=(x+(row%2)*64)%size;
        const edge=Math.min((sx%128)*.26/128,(y%64)*.075/64);
        const grain=(value-165)*.88+rand()*19-9;
        const mortar=Math.max(0,Math.min(1,(.011-edge+grain*.000045)/.002));
        data[i]=186+clay[row*8+(sx>>7)]+grain-(edge<.014?36:0);
        data[i+1]=119+grain*.56;
        data[i+2]=255*mortar;
        continue;
      } else if (kind === "castConcrete") {
        value=184+(value-165)*1.62+rand()*14-7;
        if(rand()<.004) value*=.56;
      } else if (kind === "tile") {
        const col=x>>8, row=y>>8, id=4*row+col;
        const a = (x%256)/256, b = (y%256)/256;
        const vein = Math.abs(Math.sin(5*b + a*(id%2 ? 3 : -3) + id + value*0.024));
        value = 185 + (value-164)*1.3 + tones[id] + 36*Math.exp(-vein*9) - 16*Math.exp(-vein*2);
        if (x%256 < 2 || y%256 < 2) value=125;
        else if (x%256===2 || y%256===2) value=226;
      } else if (kind === "laminate") {
        const row=Math.floor(v*12);
        const t=(2*u+row/3)%1;
        const z=v*12-row;
        const grain=z*62+2*Math.sin(t*7+row)+Math.exp(-((t-.45)**2)*90)*Math.sin(z*5);
        value=175+(value-145)*1.35+tones[row*2+Math.floor((2*u+row/3)%2)]+13*Math.sin(grain);
        if (z<0.015 || t<0.003) value=85;
      } else value=182+(value-165)*1.45;
      data[i]=data[i+1]=data[i+2]=value;
    }
    ctx.putImageData(image,0,0);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS=map.wrapT=THREE.RepeatWrapping;
  map.anisotropy=4;
  map.repeat.set(1/repeatSize[kind][0],1/repeatSize[kind][1]);
  return map;
}

let concretePreview: string | undefined;

/** The same seamless cast-concrete map, tinted for the SVG facade preview. */
export function getConcretePreview(hex: string): string {
  if (concretePreview) return concretePreview;
  const map = makeMap("castConcrete");
  const source = map.image as HTMLCanvasElement;
  const ctx = source.getContext("2d")!;
  const image = ctx.getImageData(0, 0, source.width, source.height);
  const rgb = parseInt(hex.slice(1), 16);
  const base = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
  let mean = 0;
  for (let i = 0; i < image.data.length; i += 4) mean += image.data[i];
  mean /= image.data.length / 4;
  for (let i = 0; i < image.data.length; i += 4) {
    const variation = (image.data[i] - mean) * 0.4;
    for (let c = 0; c < 3; c++) image.data[i + c] = Math.max(0, Math.min(255, base[c] + variation));
  }
  ctx.putImageData(image, 0, 0);
  concretePreview = source.toDataURL("image/png");
  map.dispose();
  return concretePreview;
}

export function finishSurface(material: any, geometry: any, inverse: any, kind: Finish | null,
  floor: boolean, maps: Map<string,any>, bounds: number[], glossy: boolean) {
  const pos=geometry.getAttribute("position");
  const uv:number[]=[], contacts:number[]=[];
  const p=new THREE.Vector3();
  const [left,right,front,back]=bounds;
  for(let i=0;i<pos.count;i++) {
    p.fromBufferAttribute(pos,i).applyMatrix4(inverse);
    const normal=geometry.getAttribute("normal");
    const n=new THREE.Vector3().fromBufferAttribute(normal,i).transformDirection(inverse);
    const dx=Math.abs(n.x), dz=Math.abs(n.z);
    const along=p.x*n.z-p.z*n.x;
    uv.push(floor?p.x:along,floor?p.z:p.y);
    contacts.push(floor || dx<0.001 ? p.x-left : 10, floor || dx<0.001 ? right-p.x : 10,
      floor || dz<0.001 ? p.z-front : 10, floor || dz<0.001 ? back-p.z : 10, p.y);
  }
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv,2));
  const attr=new THREE.InterleavedBuffer(new Float32Array(contacts),5);
  geometry.setAttribute("edges",new THREE.InterleavedBufferAttribute(attr,4,0));
  geometry.setAttribute("elevation",new THREE.InterleavedBufferAttribute(attr,1,4));
  if (material.userData.surfaceReady) return;
  material.userData.surfaceReady = true;
  if(kind) {
    if(!maps.has(kind)) maps.set(kind,makeMap(kind));
    material.map=maps.get(kind);
    material.color.multiplyScalar(floor?1.32:1.04);
    material.roughness=kind==="tile" ? (glossy ? 0.19 : 0.89) : kind==="laminate" ? 0.98 : 0.87;
    if(kind==="laminate" || kind==="tile") {
      material.metalness=0;
      material.envMapIntensity=kind==="tile" && glossy ? 1.15 : 0.16;
    }
  } else {
    material.roughness=1;
    material.metalness=0;
    material.envMapIntensity=0.15;
  }
  material.customProgramCacheKey=()=>floor?"floor-contact-"+kind:"wall-contact-"+kind;
  // Integrate narrow grout lines over a pixel footprint at shallow viewing angles.
  const grout=kind==="tile" ? `
    vec2 grid = vMapUv * 4.;
    vec2 fw = max(fwidth(grid),vec2(.0001));
    vec2 d = abs(fract(grid+.5)-.5);
    vec2 line = (1.-smoothstep(vec2(.001),.001+fw,d))*min(vec2(1.),.006/fw);
    occlusion *= 1.-.76*max(line.x,line.y);
  ` : "";
  material.onBeforeCompile=(shader:any)=>{
    if(kind==="brick") {
      shader.fragmentShader=shader.fragmentShader.replace("#include <map_fragment>",`
        vec3 clay = texture2D(map,vMapUv).rgb;
        diffuseColor.rgb=mix(diffuseColor.rgb*clay.r,vec3(1.,.945,.84)*clay.g,clay.b);
      `);
    }
    const vars="varying vec4 vEdges; varying float vHeight;\n";
    shader.vertexShader=vars+"attribute vec4 edges; attribute float elevation;\n"+shader.vertexShader.replace(
      "#include <begin_vertex>", "#include <begin_vertex>\nvEdges=edges; vHeight=elevation;");
    shader.fragmentShader=vars+shader.fragmentShader.replace("#include <opaque_fragment>",`
      float distEdge=max(0.,min(min(vEdges.x,vEdges.y),min(vEdges.z,vEdges.w)));
      float occlusion=1.-.34*exp(-distEdge*9.)-.23*exp(-distEdge*65.);
      ${floor ? "" : "occlusion *= 1.-.32*exp(-max(0.,vHeight-.085)*13.)-.36*exp(-max(0.,2.96-vHeight)*7.);"}
      ${grout}
      outgoingLight*=occlusion;
      #include <opaque_fragment>`);
  };
}
