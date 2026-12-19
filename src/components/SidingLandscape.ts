import * as THREE from "three";
import { innerContour } from "../data/sidingWall3D";
import { outwardEdgeNormal, type RoomPoint } from "../data/roomPolygon";

/** Low-cost landscaping kept behind and beside the facade in the exterior view. */
export function createSidingLandscape(points:RoomPoint[],mainHeight=3) {
  const radius=Math.max(...points.map(p=>Math.hypot(p.x,p.y)));
  const group=new THREE.Group();
  const resources:(THREE.BufferGeometry|THREE.Material|THREE.Texture)[]=[];
  const keep=<T extends THREE.BufferGeometry|THREE.Material|THREE.Texture>(r:T):T=>{resources.push(r);return r;};
  let seed=38127;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const c=document.createElement("canvas");c.width=c.height=512;
  const ctx=c.getContext("2d")!;
  const pixels=ctx.createImageData(512,512);
  for(let i=0;i<pixels.data.length;i+=4) {
    const v=205+rand()*36;
    pixels.data[i]=v;pixels.data[i+1]=v;pixels.data[i+2]=v;pixels.data[i+3]=255;
  }
  ctx.putImageData(pixels,0,0);
  for(let i=0;i<13000;i++) {
    const x=rand()*512,y=rand()*512;
    ctx.strokeStyle=rand()<.5?"rgba(75,85,58,.16)":"rgba(255,255,225,.2)";
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+rand()*2-1,y-1-rand()*3);ctx.stroke();
  }
  const grass=keep(new THREE.CanvasTexture(c));
  grass.wrapS=grass.wrapT=THREE.RepeatWrapping;grass.colorSpace=THREE.SRGBColorSpace;
  const size=Math.max(600,radius*40);
  grass.repeat.set(size/3,size/3);grass.anisotropy=4;
  const r=Math.max(3,radius);
  const roadZ=-r-7.5, roadWidth=5.5;
  const smooth=(x:number)=>{const t=Math.max(0,Math.min(1,x));return t*t*(3-2*t);};
  const terrain=(x:number,z:number)=>{
    const fade=smooth((Math.hypot(x,z)-r-4)/5)*smooth((Math.abs(z-roadZ)-8)/3)
      *smooth((Math.abs(z-(roadZ-4))-3)/3);
    return -.025+fade*(.085+.045*Math.sin(x*.72+z*.31)+.035*Math.cos(z*.91-x*.24));
  };
  const landGeometry=keep(new THREE.PlaneGeometry(size,size,240,240));
  landGeometry.rotateX(-Math.PI/2);
  const lp=landGeometry.getAttribute("position");
  for(let i=0;i<lp.count;i++)lp.setY(i,terrain(lp.getX(i),lp.getZ(i)));
  landGeometry.computeVertexNormals();
  const landMaterial=keep(new THREE.MeshStandardMaterial({
    color:"#a8bb8c",map:grass,roughness:1,transparent:true,depthWrite:true
  }));
  landMaterial.onBeforeCompile=(shader)=>{
    shader.vertexShader="varying float vLandDistance;\n"+shader.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvLandDistance=length(position.xz);");
    shader.fragmentShader="varying float vLandDistance;\n"+shader.fragmentShader.replace(
      "#include <opaque_fragment>","diffuseColor.a *= 1.-smoothstep(65.,180.,vLandDistance);\n#include <opaque_fragment>");
  };
  const ground=new THREE.Mesh(landGeometry,landMaterial);
  ground.receiveShadow=true;ground.renderOrder=-10;group.add(ground);
  const mats=new Map<string,THREE.MeshStandardMaterial>();
  const atmospheric=<T extends THREE.MeshStandardMaterial>(material:T):T=>{
    material.transparent=true;
    material.onBeforeCompile=shader=>{
      shader.vertexShader="varying float vSiteDistance;\n"+shader.vertexShader.replace(
        "#include <project_vertex>","#include <project_vertex>\nvec4 sitePosition=vec4(transformed,1.);\n#ifdef USE_INSTANCING\nsitePosition=instanceMatrix*sitePosition;\n#endif\nvSiteDistance=length((modelMatrix*sitePosition).xz);");
      shader.fragmentShader="varying float vSiteDistance;\n"+shader.fragmentShader.replace(
        "#include <opaque_fragment>","outgoingLight=mix(outgoingLight,vec3(.40,.49,.43),.60*smoothstep(15.,80.,vSiteDistance));\n#include <opaque_fragment>");
    };
    return material;
  };
  const mat=(color:string)=>{
    if(!mats.has(color))mats.set(color,keep(atmospheric(new THREE.MeshStandardMaterial({color,roughness:.88,side:THREE.DoubleSide}))));
    return mats.get(color)!;
  };
  const cube=keep(new THREE.BoxGeometry(1,1,1));
  const box=(x:number,y:number,z:number,w:number,h:number,d:number,color:string)=>{
    const m=new THREE.Mesh(cube,mat(color));m.position.set(x,y,z);m.scale.set(w,h,d);
    m.castShadow=true;m.receiveShadow=true;group.add(m);return m;
  };
  // Fade the distant street into the same horizon as the terrain.
  const streetMat=(color:string)=>{
    const material=keep(new THREE.MeshStandardMaterial({color,roughness:.95,transparent:true,depthWrite:false}));
    material.onBeforeCompile=(shader)=>{
      shader.vertexShader="varying vec2 vStreetPosition;\n"+shader.vertexShader
        .replace("#include <project_vertex>","#include <project_vertex>\nvStreetPosition=(modelMatrix*vec4(position,1.)).xz;");
      shader.fragmentShader="varying vec2 vStreetPosition;\n"+shader.fragmentShader.replace(
        "#include <opaque_fragment>","diffuseColor.a *= 1.-smoothstep(55.,115.,length(vStreetPosition));\n#include <opaque_fragment>");
    };
    return material;
  };
  const street=(x:number,y:number,z:number,w:number,h:number,d:number,material:THREE.Material)=>{
    const m=new THREE.Mesh(cube,material);m.position.set(x,y,z);m.scale.set(w,h,d);m.renderOrder=-5;group.add(m);
  };
  // A road and pavements behind the property.
  const span=Math.max(400,r*25);
  street(0,.12,roadZ,span,.025,roadWidth,streetMat("#737b7c"));
  const pavement=streetMat("#c0c1b6"),marking=streetMat("#d4d1ba");
  for(const z of [roadZ-roadWidth/2-.38,roadZ+roadWidth/2+.38])
    street(0,.13,z,span,.045,.72,pavement);
  for(let x=-110;x<110;x+=4.5)street(x,.14,roadZ,2,.009,.09,marking);
  // Paving follows the actual facade contour, including re-entrant corners.
  const pathOuter=innerContour(points,i=>outwardEdgeNormal(points,i),-.85);
  const pathInner=innerContour(points,i=>outwardEdgeNormal(points,i),-.10);
  const pathVerts:number[]=[];
  const toLocal=(p:RoomPoint)=>[p.x,-.018,p.y];
  for(let i=0;i<points.length;i++) {
    const j=(i+1)%points.length,a=toLocal(pathInner[i]),b=toLocal(pathInner[j]),c=toLocal(pathOuter[j]),d=toLocal(pathOuter[i]);
    pathVerts.push(...a,...b,...c,...a,...c,...d);
  }
  const paving=keep(new THREE.BufferGeometry());
  paving.setAttribute("position",new THREE.Float32BufferAttribute(pathVerts,3));paving.computeVertexNormals();
  const path=new THREE.Mesh(paving,mat("#c6c3af"));path.receiveShadow=true;path.userData.houseAttached=true;group.add(path);
  // Extend the front apron across the width of the property to the pavement.
  const curbZ=roadZ+roadWidth/2+.74;
  const apronVerts:number[]=[];
  for(let i=0;i<points.length;i++) {
    const a=points[i],b=points[(i+1)%points.length];
    if(outwardEdgeNormal(points,i).y>=-.001)continue;
    const p=[a.x,-.019,a.y],q=[b.x,-.019,b.y];
    const s=[a.x,-.019,curbZ],t=[b.x,-.019,curbZ];
    apronVerts.push(...p,...q,...t,...p,...t,...s);
  }
  const apronGeometry=keep(new THREE.BufferGeometry());
  apronGeometry.setAttribute("position",new THREE.Float32BufferAttribute(apronVerts,3));
  apronGeometry.computeVertexNormals();
  const apron=new THREE.Mesh(apronGeometry,mat("#c6c3af"));
  apron.receiveShadow=true;group.add(apron);
  const homes:THREE.Group[]=[],walks:THREE.Mesh[]=[];
  // Embossed horizontal siding, with the same physical course proportions as the main facade.
  const sidingCanvas=document.createElement("canvas");sidingCanvas.width=sidingCanvas.height=512;
  const sc=sidingCanvas.getContext("2d")!;
  const courses=20,course=512/courses;
  for(let row=0;row<courses;row++) {
    const y=row*course,gradient=sc.createLinearGradient(0,y,0,y+course);
    gradient.addColorStop(0,"#a4a4a4");gradient.addColorStop(.07,"#e5e5e5");
    gradient.addColorStop(.17,"#fafafa");gradient.addColorStop(.48,"#eeeeee");
    gradient.addColorStop(.51,"#c9c9c9");gradient.addColorStop(.55,"#f8f8f8");
    gradient.addColorStop(1,"#eeeeee");sc.fillStyle=gradient;sc.fillRect(0,y,512,course+1);
    sc.strokeStyle="rgba(90,90,90,.10)";sc.lineWidth=.6;
    for(let k=0;k<8;k++) {
      sc.beginPath();sc.moveTo(0,y+rand()*course);
      sc.bezierCurveTo(170,y+rand()*course,340,y+rand()*course,512,y+rand()*course);sc.stroke();
    }
  }
  const sidingMap=keep(new THREE.CanvasTexture(sidingCanvas));sidingMap.colorSpace=THREE.SRGBColorSpace;
  sidingMap.wrapS=sidingMap.wrapT=THREE.RepeatWrapping;sidingMap.anisotropy=4;
  const facadeColors=["#c9c4af","#d1c5ae","#b9c3bc","#b7c8ce","#c5ae98","#d7d2c4"];
  const facadeMaterials=facadeColors.map(color=>keep(atmospheric(new THREE.MeshStandardMaterial({color,map:sidingMap,roughness:.85}))));
  const roofGeom=keep(new THREE.BufferGeometry());
  roofGeom.setAttribute("position",new THREE.Float32BufferAttribute([
    -.5,0,-.5,.5,0,-.5,0,.38,-.5, -.5,0,.5,0,.38,.5,.5,0,.5,
    -.5,0,-.5,0,.38,-.5,0,.38,.5, -.5,0,-.5,0,.38,.5,-.5,0,.5,
    .5,0,-.5,.5,0,.5,0,.38,.5, .5,0,-.5,0,.38,.5,0,.38,-.5
  ],3));roofGeom.computeVertexNormals();
  const slopeEnds=keep(new THREE.BufferGeometry());
  slopeEnds.setAttribute("position",new THREE.Float32BufferAttribute([
    -.5,0,-.5, -.5,0,.5, -.5,1,.5,
    .5,0,-.5, .5,1,.5, .5,0,.5,
    -.5,0,.5, .5,0,.5, .5,1,.5,
    -.5,0,.5, .5,1,.5, -.5,1,.5
  ],3));slopeEnds.computeVertexNormals();
  const plots:{x:number;z:number;streetSide:number}[]=[];
  const reach=Math.max(95,r*5);
  const xs=points.map(p=>p.x),zs=points.map(p=>p.y);
  const siteWidth=Math.max(...xs)-Math.min(...xs),siteDepth=Math.max(...zs)-Math.min(...zs);
  const longSide=Math.max(siteWidth,siteDepth),shortSide=Math.min(siteWidth,siteDepth);
  for(let x=-reach;x<=reach;x+=17+rand()*5)
    plots.push({x,z:2*roadZ-rand()*.8,streetSide:-1});
  for(let x=-reach;x<=reach;x+=17+rand()*5) {
    if(Math.abs(x)<r+12)continue;
    plots.push({x,z:0,streetSide:1});
  }
  for(let idx=0;idx<plots.length;idx++) {
    const {x,z,streetSide}=plots[idx];
    // Keep the surrounding houses on the same scale as the project.
    const w=Math.max(3,Math.min(10,longSide*(.64+rand()*.19)));
    const d=Math.max(3,Math.min(8,shortSide*(.80+rand()*.22)));
    const h=Math.max(2.2,Math.min(3.3,mainHeight*(.84+rand()*.14)));
    const home=new THREE.Group();home.position.set(x,0,z);home.rotation.y=(streetSide===1?Math.PI:0)+(rand()-.5)*.12;group.add(home);homes.push(home);
    const homeBox=(bx:number,by:number,bz:number,bw:number,bh:number,bd:number,color:string)=>{
      const m=new THREE.Mesh(cube,mat(color));m.position.set(bx,by,bz);m.scale.set(bw,bh,bd);
      m.castShadow=true;m.receiveShadow=true;home.add(m);
    };
    const facade=new THREE.Mesh(cube,facadeMaterials[idx%facadeMaterials.length]);
    facade.position.y=h/2-.04;facade.scale.set(w,h,d);home.add(facade);
    homeBox(0,.1,0,w+.12,.28,d+.12,"#8d8a80");
    const roofColor=["#847262","#667575","#876b59","#656c74"][idx%4];
    // Alternate matching siding and roof-coloured corner trims.
    const cornerColor=idx%2===0?roofColor:facadeColors[idx%facadeColors.length];
    for(const sx of [-1,1]) for(const sz of [-1,1]) {
      homeBox(sx*(w/2-.055),h/2,sz*(d/2+.025),.15,h,.065,cornerColor);
      homeBox(sx*(w/2+.025),h/2,sz*(d/2-.055),.065,h,.15,cornerColor);
    }
    if(idx%3===0) {
      homeBox(0,h+.04,0,w+.42,.24,d+.42,roofColor);
      for(const side of [-1,1]) {
        homeBox(0,h+.23,side*(d/2+.10),w+.42,.28,.18,"#b8b5aa");
        homeBox(side*(w/2+.10),h+.23,0,.18,.28,d+.42,"#b8b5aa");
      }
    } else if(idx%3===1) {
      const roof=new THREE.Mesh(roofGeom,mat(roofColor));
      roof.position.y=h-.04;roof.scale.set(w+.65,Math.min(w*.42,4.2),d+.65);home.add(roof);
    } else {
      // Single slope roof with closed triangular ends.
      const roof=new THREE.Mesh(cube,mat(roofColor));
      roof.position.y=h+.48;roof.scale.set(w+.65,.19,d+1);
      roof.rotation.x=-Math.atan(1.05/d);home.add(roof);
      const ends=new THREE.Mesh(slopeEnds,mat(facadeColors[idx%facadeColors.length]));
      ends.position.y=h-.04;ends.scale.set(w,1.05,d);home.add(ends);
    }
    for(const dx of [-.31,.31]) {
      homeBox(dx*w,h*.55,d/2+.045,1.15,1.20,.10,"#e1dbcc");
      homeBox(dx*w,h*.55,d/2+.105,.98,1.03,.04,"#758c94");
      homeBox(dx*w,h*.55,d/2+.135,.04,1.03,.045,"#e1dbcc");
    }
    for(const side of [-1,1]) for(const dz of [-.25,.25]) {
      homeBox(side*(w/2+.045),h*.55,dz*d,.10,1.20,1.15,"#e1dbcc");
      homeBox(side*(w/2+.105),h*.55,dz*d,.04,1.03,.98,"#758c94");
    }
    for(const dx of [-.27,.27]) {
      homeBox(dx*w,h*.55,-d/2-.045,1.15,1.20,.10,"#e1dbcc");
      homeBox(dx*w,h*.55,-d/2-.105,.98,1.03,.04,"#758c94");
    }
    if(idx%4===1) {
      const annex=new THREE.Mesh(cube,facadeMaterials[idx%facadeMaterials.length]);
      annex.position.set(w/2+1.25,1.27,-d*.13);annex.scale.set(2.5,2.7,d*.64);home.add(annex);
      homeBox(w/2+1.25,2.66,-d*.13,2.8,.22,d*.64+.35,roofColor);
    }
    homeBox(0,1.08,d/2+.05,.98,2.12,.10,"#796856");
    homeBox(0,h-.04,d/2+.03,w+.1,.12,.12,"#ddd5c5");
    const angle=home.rotation.y,doorX=x+Math.sin(angle)*d/2,doorZ=z+Math.cos(angle)*d/2;
    const startZ=roadZ+streetSide*(roadWidth/2+.74),dx=doorX-x,dz=doorZ-startZ;
    const walk=box((x+doorX)/2,.13,(startZ+doorZ)/2,1.25,.045,Math.hypot(dx,dz),"#c6c3af");
    walk.userData.siteAnchor=home.position.clone();
    walk.rotation.y=Math.atan2(dx,dz);
    walks.push(walk);
  }
  // Batch repeated houses and paths by geometry and material.
  const batches=new Map<string,{geometry:THREE.BufferGeometry;material:THREE.Material|THREE.Material[];matrices:THREE.Matrix4[];anchors:THREE.Vector3[]}>();
  const moving: {mesh:THREE.InstancedMesh; matrices:THREE.Matrix4[]; anchors:THREE.Vector3[]; values:Float32Array}[]=[];
  const register=(mesh:THREE.InstancedMesh,anchors:THREE.Vector3[])=>{
    const matrices=anchors.map((_,i)=>{const m=new THREE.Matrix4();mesh.getMatrixAt(i,m);return m;});
    moving.push({mesh,matrices,anchors,values:new Float32Array(anchors.length).fill(1)});
  };
  const collect=(mesh:THREE.Mesh,matrix:THREE.Matrix4,anchor:THREE.Vector3)=>{
    const material=mesh.material;
    if(Array.isArray(material))return;
    const key=mesh.geometry.uuid+material.uuid;
    if(!batches.has(key))batches.set(key,{geometry:mesh.geometry,material,matrices:[],anchors:[]});
    batches.get(key)!.matrices.push(matrix);
    batches.get(key)!.anchors.push(anchor.clone());
  };
  for(const home of homes) {
    home.updateMatrix();
    for(const child of home.children)if(child instanceof THREE.Mesh) {
      child.updateMatrix();collect(child,new THREE.Matrix4().multiplyMatrices(home.matrix,child.matrix),home.position);
    }
    group.remove(home);
  }
  for(const walk of walks){walk.updateMatrix();collect(walk,walk.matrix.clone(),walk.userData.siteAnchor);group.remove(walk);}
  for(const batch of batches.values()) {
    const mesh=new THREE.InstancedMesh(batch.geometry,batch.material,batch.matrices.length);
    batch.matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));
    mesh.receiveShadow=true;group.add(mesh);register(mesh,batch.anchors);
  }
  // Instanced foliage and trunks keep the draw count low.
  const leaves:{x:number;y:number;z:number;s:number;col:string;ax:number;az:number}[]=[];
  const trunks:{x:number;z:number;h:number}[]=[];
  const colors=["#779957","#89a765","#66884f","#98ad70"];
  const tree=(x:number,z:number,h:number)=>{
    trunks.push({x,z,h:h*.58});
    const col=colors[Math.floor(rand()*colors.length)];
    leaves.push({x,y:h*.76,z,s:h*.31,col,ax:x,az:z});
    for(let k=0;k<4;k++) {
      const a=k*Math.PI/2+rand()*.4;
      leaves.push({x:x+Math.cos(a)*h*.19,y:h*(.66+rand()*.17),z:z+Math.sin(a)*h*.19,s:h*(.19+rand()*.06),col,ax:x,az:z});
    }
  };
  const firs:{x:number;z:number;h:number;col:string}[]=[];
  const fir=(x:number,z:number,h:number)=>{
    firs.push({x,z,h,col:["#526f58","#597963","#496955"][Math.floor(rand()*3)]});
    trunks.push({x,z,h:h*.42});
  };
  const mixedTree=(x:number,z:number,h:number)=>{
    if(Math.abs(z-roadZ)<roadWidth/2+1.1)return;
    // Keep the main frontage and its approach completely clear.
    if(Math.abs(x)<r+7 && z>roadZ+roadWidth/2 && z<r+20)return;
    if(plots.some(p=>Math.abs(p.x-x)<8 && Math.abs(p.z-z)<6.5))return;
    if(plots.some(p=>Math.abs(p.x-x)<1.4 && Math.abs(p.z-z)<12))return;
    if(rand()<.48)fir(x,z,h*2.15);else tree(x,z,h*1.7);
  };
  // Mixed woodland beyond the neighbouring plots.
  for(let z=roadZ-10;z>=roadZ-43;z-=2.0+rand()*.9) {
    for(let x=-reach;x<=reach;x+=2.2+rand()*1.7) {
      mixedTree(x+rand()*.5,z+rand()*.5,1.7+rand()*1.25);
    }
  }
  for(let x=-reach;x<=reach;x+=5+rand()*3) {
    if(Math.abs(x)<r+3)continue;
    mixedTree(x,-r-2.1,1.4+rand()*.8);
  }
  // Continue the woodland around the site so every orbit direction has a horizon.
  for(let z=-68;z<=68;z+=3.8+rand()) {
    for(let x=-68;x<=68;x+=3.8+rand()*1.8) {
      const distance=Math.hypot(x,z);
      if(distance<37 || distance>69 || z<roadZ-8 || Math.abs(z-roadZ)<3)continue;
      mixedTree(x+rand(),z+rand(),1.8+rand()*1.25);
    }
  }
  for(let z=-34;z<=34;z+=3.4+rand()*.8) {
    for(let x=-34;x<=34;x+=3.4+rand()*1.5) {
      const distance=Math.hypot(x,z);
      if(distance<r+13 || distance>35 || Math.abs(z-roadZ)<8)continue;
      mixedTree(x+rand()*.7,z+rand()*.7,1.8+rand()*1.1);
    }
  }
  for(const home of homes) for(const side of [-1,1]) {
    mixedTree(home.position.x+side*8.6,home.position.z-.2,2.5+rand()*1.5);
  }
  const dummy=new THREE.Object3D();
  const leafCanvas=document.createElement("canvas");leafCanvas.width=leafCanvas.height=256;
  const lc=leafCanvas.getContext("2d")!;lc.fillStyle="#d6d6d6";lc.fillRect(0,0,256,256);
  for(let k=0;k<11000;k++) {
    const v=Math.floor(125+rand()*125);
    lc.fillStyle="rgb("+v+","+v+","+v+")";
    lc.beginPath();lc.ellipse(rand()*256,rand()*256,1+rand()*2,.6+rand(),rand()*Math.PI,0,Math.PI*2);lc.fill();
  }
  const leafMap=keep(new THREE.CanvasTexture(leafCanvas));leafMap.colorSpace=THREE.SRGBColorSpace;
  const foliageMat=keep(atmospheric(new THREE.MeshStandardMaterial({color:"#ffffff",map:leafMap,roughness:1})));
  const foliage=new THREE.InstancedMesh(keep(new THREE.IcosahedronGeometry(1,1)),foliageMat,leaves.length);
  leaves.forEach((v,i)=>{
    dummy.position.set(v.x,v.y+terrain(v.x,v.z)+.055,v.z);dummy.scale.set(v.s,v.s*1.16,v.s);dummy.rotation.set(0,rand()*6.28,0);
    dummy.updateMatrix();foliage.setMatrixAt(i,dummy.matrix);foliage.setColorAt(i,new THREE.Color(v.col));
  });
  foliage.receiveShadow=true;group.add(foliage);
  register(foliage,leaves.map(v=>new THREE.Vector3(v.ax,terrain(v.ax,v.az),v.az)));
  const stems=new THREE.InstancedMesh(keep(new THREE.CylinderGeometry(.055,.085,1,7)),mat("#76614a"),trunks.length);
  trunks.forEach((v,i)=>{
    dummy.position.set(v.x,v.h/2+terrain(v.x,v.z),v.z);dummy.scale.set(Math.max(1,v.h*.75),v.h,Math.max(1,v.h*.75));dummy.rotation.set(0,0,0);
    dummy.updateMatrix();stems.setMatrixAt(i,dummy.matrix);
  });
  group.add(stems);
  register(stems,trunks.map(v=>new THREE.Vector3(v.x,terrain(v.x,v.z),v.z)));
  const firLayers=new THREE.InstancedMesh(keep(new THREE.ConeGeometry(1,1,9,1)),
    keep(atmospheric(new THREE.MeshStandardMaterial({color:"#ffffff",map:leafMap,roughness:1}))),firs.length*4);
  firs.forEach((v,i)=>{
    for(let tier=0;tier<4;tier++) {
      const t=tier/4,rad=v.h*(.25-t*.17);
      dummy.position.set(v.x,terrain(v.x,v.z)+v.h*(.32+t*.72),v.z);
      dummy.scale.set(rad,v.h*(.45-t*.09),rad);
      dummy.rotation.set(0,i*.71,0);dummy.updateMatrix();
      firLayers.setMatrixAt(i*4+tier,dummy.matrix);firLayers.setColorAt(i*4+tier,new THREE.Color(v.col));
    }
  });
  firLayers.receiveShadow=true;group.add(firLayers);
  register(firLayers,firs.flatMap(v=>Array.from({length:4},()=>new THREE.Vector3(v.x,terrain(v.x,v.z),v.z))));
  const cameraLocal=new THREE.Vector3(),axis=new THREE.Vector3(0,1,0),matrix=new THREE.Matrix4();
  let lastX=NaN,lastZ=NaN;
  const update=(cameraPosition:THREE.Vector3,yaw:number)=>{
    cameraLocal.copy(cameraPosition).applyAxisAngle(axis,yaw*Math.PI/180);
    if(Math.abs(cameraLocal.x-lastX)+Math.abs(cameraLocal.z-lastZ)<.025)return;
    lastX=cameraLocal.x;lastZ=cameraLocal.z;
    const length=Math.hypot(lastX,lastZ)||1,dx=lastX/length,dz=lastZ/length;
    for(const entry of moving) {
      let changed=false;
      entry.anchors.forEach((anchor,i)=>{
        const depth=anchor.x*dx+anchor.z*dz,lateral=Math.abs(anchor.x*dz-anchor.z*dx);
        const nearCamera=1-smooth((Math.hypot(anchor.x-lastX,anchor.z-lastZ)-8)/12);
        const inFront=smooth((depth-r-1)/5)*(1-smooth((lateral-r*.55)/(r*.65)));
        const visibility=1-Math.max(nearCamera,inFront);
        if(Math.abs(entry.values[i]-visibility)<.002)return;
        entry.values[i]=visibility;changed=true;
        matrix.copy(entry.matrices[i]);
        const e=matrix.elements,v=Math.max(.00001,visibility);
        for(const j of [0,1,2,4,5,6,8,9,10])e[j]*=v;
        e[12]=anchor.x+(e[12]-anchor.x)*v;
        e[13]=anchor.y+(e[13]-anchor.y)*v;
        e[14]=anchor.z+(e[14]-anchor.z)*v;
        entry.mesh.setMatrixAt(i,matrix);
      });
      if(changed){entry.mesh.instanceMatrix.needsUpdate=true;entry.mesh.frustumCulled=false;}
    }
  };
  return {group,update,dispose:()=>{for(const r of resources)r.dispose();}};
}
