// Mounted only inside the Whiteboard tab. Board content is scoped to one viewer.
window.Whiteboard=(()=>{
 let session;
 const clone=v=>JSON.parse(JSON.stringify(v));
 const colors=['#b585ff','#6addbb','#ffbf58','#ff81b9','#66cbff','#ffffff'];
 const color=v=>colors.includes(v)?v:colors[0];
 const button=(action,label,title=label)=>`<button type="button" data-w="${esc(action)}" title="${esc(title)}" aria-label="${esc(title)}">${label}</button>`;
 function reset(){
  if(session){session.root.querySelector('dialog')?.close();clearTimeout(session.timer);session.root.remove();session=null}
 }
 function mount(host){
  if(session?.scope!==tabCacheScope())reset();
  if(!session)session=create();
  host.append(session.root);
  session.refresh().catch(()=>{});
 }
 function create(){
  const root=document.createElement('section'),scope=tabCacheScope(),admin=isAdmin(),room=state.roomId;
  const s={root,scope,refresh,save,dirty:false,images:new Map()};
  const alive=()=>session===s&&scope===tabCacheScope();
  const local=state.mode==='local';
  const q=x=>root.querySelector(x);
  let list=[],revision=null,id,version,doc,pending,loading=0,serial=0,history=[],future=[],clipboard,selected,gesture,source;
  let zoom=1,x=40,y=50,tool='Select',ink=colors[0],width=4,radius=18,arrowWidth=4,placing=null,snap=true,query='',match=0;
  root.className='wb panel'+(window.innerWidth<=800?' fold':'');
  root.innerHTML=`<aside></aside><div class="wb-main"><header>${button('sidebar','☰','Toggle boards')}<strong></strong>
   <small></small><input type="search" placeholder="Search board" aria-label="Search board">
   ${button('find','Find') }${button('full','⛶','Fullscreen')}
   ${admin?button('rename','Rename')+button('delete-board','Delete board')+button('save','Save')+button('publish','Publish'):''}</header>
   <div class="wb-view" tabindex="0"><div class="wb-world"></div><div class="wb-pointer"></div></div>
   <div class="wb-tools"></div><div class="wb-foot"><span></span><div>
   ${button('out','−','Zoom out')}<output></output>${button('in','+','Zoom in')}${button('fit','Fit')}${button('map','Map')}</div></div>
   <svg class="wb-map" viewBox="0 0 180 104"></svg></div><dialog></dialog>
   <input hidden type="file" accept="image/png,image/jpeg,image/webp"></section>`;
  const view=q('.wb-view'),world=q('.wb-world'),map=q('.wb-map'),dialog=q('dialog');
  const status=t=>q('.wb-main>header small').textContent=t;
  const hint=t=>q('.wb-foot span').textContent=t;
  const current=()=>list.find(b=>b.id===id);
  const get=k=>doc?.items.find(i=>i.id===k);
  function sidebar(){
   q('aside').innerHTML=(admin?button('new','＋ New board'):'')+list.map(b=>button('open/'+b.id,esc(b.title)+(admin&&b.version!==b.published?' <small>Draft</small>':''),b.title)).join('');
   for(const el of root.querySelectorAll('aside button'))el.classList.toggle('chosen',el.dataset.w==='open/'+id);
   q('strong').textContent=doc?.title||'Whiteboard';
   for(const el of root.querySelectorAll('header [data-w="delete-board"],header [data-w="rename"],header [data-w="publish"],header [data-w="save"]'))el.hidden=!doc;
  }
  function fail(e){
   if(!alive())return;
   status('Sync issue');hint(e.message);syncHealth(false);
   if(s.dirty)q('.wb-main>header small').innerHTML=button('copyboard','Save a copy')+button('reload','Reload');
  }
  async function refresh(shared){
   if(editing||!alive()||s.dirty||pending||gesture||placing||loading||dialog.open)return;
   const token=++serial;
   try{
    const result=shared||(local?{data:state.data.boards||[]}:await rpc('get_boards',{p_room:room,p_revision:revision}));
    if(!alive()||token!==serial||editing||s.dirty||gesture||placing||dialog.open)return;
    if(catalog!==state.data?.items)refreshListPhotos();
    if(result.data){list=result.data;revision=result.revision}
    s.index={data:list,revision};
    sidebar();
    if(!list.length){doc=null;id=null;sidebar();status('');paint();return}
    if(!current()||current().version!==version||!doc)await open(current()?.id||list[0].id);
    else status(admin?(current().published===version?'Published':'Draft saved'):'View only');
   }catch(e){fail(e);throw e}
  }
  async function open(key){
   if(s.dirty)await save();
   const token=++serial;
   loading=token;status('Loading…');
   try{
    const r=local?{data:clone(list.find(b=>b.id===key).doc),revision:list.find(b=>b.id===key).version}:await rpc('get_boards',{p_room:room,p_id:key});
    if(!alive()||token!==serial||s.dirty)return;
    const changed=id!==key;
    placing=null;tool='Select';id=key;doc=r.data;version=Number(r.revision);history=[];future=[];selected=source=null;
    status(admin?(current()?.published===version?'Published':'Draft'):'View only');
    sidebar();paint();if(changed)fit();
   }finally{if(loading===token)loading=0}
  }
  async function save(publish=false,copy=false){
   clearTimeout(s.timer);
   if(!admin||!doc||!alive())return;
   if(gesture){s.timer=setTimeout(()=>save().catch(fail),1100);return}
   if(pending){await pending;return save(publish,copy)}
   if(!s.dirty&&!publish&&!copy)return;
   const payload=clone(doc),stamp=serial;
   status('Saving…');
   pending=(async()=>{
    const r=local?{id:copy||!id?uid():id,version:(version||0)+1,published:publish?(version||0)+1:current()?.published}:
     await rpc('save_board',{p_room:room,p_id:copy?null:id||null,p_version:version||0,p_doc:payload,p_publish:publish});
    if(!alive())return;
    id=r.id;version=r.version;
    const row={...r,title:payload.title};
    if(local)row.doc=payload;
    list=[...list.filter(b=>b.id!==id),row];revision=null;
    if(local){state.data.boards=list;localSave()}
    s.dirty=serial!==stamp;
    status(s.dirty?'Unsaved':publish?'Published':'Draft saved');sidebar();
    if(!s.dirty)hint('');
    if(!local)s.index=null;
   })();
   try{await pending}finally{pending=null}
  }
  function checkpoint(){history.push(clone(doc));if(history.length>40)history.shift();future=[]}
  function changed(redraw=true){
   serial++;s.dirty=true;status('Unsaved');clearTimeout(s.timer);
   s.timer=setTimeout(()=>save().catch(fail),1100);if(redraw)paint();
  }
  function edit(fn){checkpoint();fn();changed()}
  function popup(title,html,accept,label='Done'){
   dialog.innerHTML=`<form><header><strong>${esc(title)}</strong>${button('close','×','Close')}</header>${html}${accept?'<button class="btn primary">'+label+'</button>':''}</form>`;
   dialog.querySelector('form').onsubmit=e=>{e.preventDefault();if(accept)accept(new FormData(e.target));dialog.close()};
   dialog.showModal();
  }
  async function confirmBoardDeletion(){
   const target=doc;
   await save();
   if(!alive()||!admin||!id||doc!==target||s.dirty||loading||dialog.open)return;
   const key=id,expected=version;
   dialog.innerHTML=`<form><header><strong>Delete board?</strong></header>
    <p>Permanently delete <b>${esc(doc.title)}</b>, including its draft and any published version? This cannot be undone in the panel.</p>
    <div class="flex">${button('close','Cancel')}<button type="submit" class="btn danger">Delete board</button></div></form>`;
   dialog.querySelector('form').onsubmit=async e=>{
    e.preventDefault();
    if(!alive()||!dialog.open||loading||id!==key||version!==expected||s.dirty)return;
    loading=++serial;
    dialog.close();root.inert=true;
    try{
     const remaining=list.filter(b=>b.id!==key);
     if(local){
      const previous=state.data.boards;
      state.data.boards=remaining;
      try{localSave()}catch(err){state.data.boards=previous;throw err}
     }else await rpc('delete_board',{p_room:room,p_id:key,p_version:expected});
     if(!alive())return;
     clearTimeout(s.timer);list=remaining;revision=null;s.index=null;
     doc=id=version=selected=source=placing=null;history=[];future=[];tool='Select';
     if(clipboard?.board===key)clipboard=null;
     sidebar();paint();status('');hint('Board deleted');
     if(list.length)await open(list[0].id);
    }catch(err){fail(err)}
    finally{loading=0;root.inert=false}
   };
   dialog.showModal();
   dialog.querySelector('[data-w="close"]').focus();
  }
  function titleForm(fresh){
   popup(fresh?'New board':'Rename board',`<input name="title" required maxlength="80" placeholder="Board name" value="${fresh?'':esc(doc.title)}">`,f=>{
    const title=f.get('title').trim();if(!title)return;
    if(fresh){placing=null;tool='Select';id=version=null;doc={title,items:[]};history=[];future=[];selected=null;changed();fit();save().catch(fail)}
    else edit(()=>doc.title=title);
    sidebar();
   });
  }
  function editCard(i,fresh=false){
   const palette=colors.map((c,n)=>`<label title="${['Purple','Mint','Gold','Pink','Blue','White'][n]}"><input type="radio" name="color" value="${c}" ${c===(i.color||ink)?'checked':''}><i style="background:${c}"></i></label>`).join('');
   popup(fresh?'New '+i.kind:'Edit '+i.kind,`<label>Title<input name="title" maxlength="100" autofocus value="${esc(i.title)}"></label>
    <fieldset><legend>Card color</legend>${palette}</fieldset>`,f=>{
     const fields={title:f.get('title').trim()||i.kind,color:color(f.get('color'))};
     if(!fresh)return edit(()=>Object.assign(i,fields));
     placing={...i,...fields};tool='Place';selected=source=null;paint();view.focus();
     hint('Click to place - Esc to cancel');
    },fresh?'Choose position':'Save card');
  }
  async function image(key){
   if(s.images.has(key))return s.images.get(key);
   const data=local?state.data.boardImages[key]:await rpc('get_board_image',{p_room:room,p_image:key});
   if(!data?.startsWith('data:image/webp;base64,'))throw Error('Image unavailable');
   s.images.set(key,data);return data;
  }
  const requests=new Map();
  function loadImage(el){
   const key=el.dataset.image;
   if(!key)return;
   if(!requests.has(key))requests.set(key,image(key).finally(()=>requests.delete(key)));
   requests.get(key).then(url=>el.src=url).catch(e=>{el.alt='Image unavailable';fail(e)});
  }
  const items=()=>doc?.items||[];
  const boxes=()=>items().filter(i=>i.kind!=='Arrow');
  const round=n=>snap?Math.round(n/16)*16:Math.round(n);
  function point(e){
   const r=view.getBoundingClientRect();
   return {x:Math.round(((e.clientX-r.left)*view.clientWidth/r.width-x)/zoom),y:Math.round(((e.clientY-r.top)*view.clientHeight/r.height-y)/zoom)};
  }
  function add(kind,props={}){
   const i={kind,id:uid(),title:kind==='Image'?'':kind,body:'',color:ink,w:256,h:160,x:round((view.clientWidth/2-x)/zoom-128),y:round((view.clientHeight/2-y)/zoom-80),...props};
   selected=i.id;tool='Select';edit(()=>doc.items.push(i));return i;
  }
  async function upload(file,pos){
   if(!admin||!doc||!file||!/^image\/(png|jpeg|webp)$/.test(file.type)||file.size>12000000)throw Error('Choose a PNG, JPEG or WebP under 12 MB');
   const target=doc;
   const img=await createImageBitmap(file),c=document.createElement('canvas');
   let data;
   for(let size=1440;size>=320;size=Math.floor(size*.8)){
    const scale=Math.min(1,size/Math.max(img.width,img.height));
    c.width=Math.max(1,img.width*scale);c.height=Math.max(1,img.height*scale);
    c.getContext('2d').drawImage(img,0,0,c.width,c.height);data=c.toDataURL('image/webp',.8);
    if(data.length<=240000)break;
   }
   img.close();
   if(data.length>240000||!data.startsWith('data:image/webp'))throw Error('Image too large');
   if(!alive()||target!==doc||loading||dialog.open)return;
   const key=local?uid():await rpc('add_board_image',{p_room:room,p_payload:data});
   if(local)(state.data.boardImages??={})[key]=data;
   if(!alive()||target!==doc||loading||dialog.open)return;
   s.images.set(key,data);add('Image',{image:key,w:320,h:Math.round(320*c.height/c.width)+40,...pos});
  }
  function bounds(){
   const a=boxes();if(!a.length)return {l:0,t:0,w:600,h:400};
   const l=Math.min(...a.map(i=>i.x)),t=Math.min(...a.map(i=>i.y));
   return {l,t,w:Math.max(...a.map(i=>i.x+i.w))-l,h:Math.max(...a.map(i=>i.y+i.h))-t};
  }
  function fit(){
   const b=bounds();zoom=Math.max(.02,Math.min(1,(view.clientWidth-50)/b.w,(view.clientHeight-90)/b.h));
   x=(view.clientWidth-b.w*zoom)/2-b.l*zoom;y=(view.clientHeight-b.h*zoom)/2-b.t*zoom;transform();
  }
  function scale(f){
   const z=Math.min(4,Math.max(.02,zoom*f)),a=view.clientWidth/2,b=view.clientHeight/2;
   x=a-(a-x)*z/zoom;y=b-(b-y)*z/zoom;zoom=z;transform();
  }
  function transform(){
   cursor();
   world.style.transform=`translate(${x}px,${y}px) scale(${zoom})`;
   view.style.backgroundPosition=`${x}px ${y}px`;q('output').textContent=Math.round(zoom*100)+'%';
   const b=bounds(),k=Math.min(160/b.w,84/b.h);
   map.innerHTML=boxes().map(i=>`<rect x="${10+(i.x-b.l)*k}" y="${10+(i.y-b.t)*k}" width="${i.w*k}" height="${i.h*k}" fill="${color(i.color)}" opacity=".6"/>`).join('')+
    `<rect x="${10+(-x/zoom-b.l)*k}" y="${10+(-y/zoom-b.t)*k}" width="${view.clientWidth*k/zoom}" height="${view.clientHeight*k/zoom}" fill="none" stroke="white"/>`;
   map.onclick=e=>{const r=map.getBoundingClientRect();x=view.clientWidth/2-(b.l+((e.clientX-r.left)*180/r.width-10)/k)*zoom;y=view.clientHeight/2-(b.t+((e.clientY-r.top)*104/r.height-10)/k)*zoom;transform()};
  }
  function line(i){
   const a=get(i.from),b=get(i.to);if(!a||!b)return '';
   const edge=(p,r)=>{
    const dx=r.x+r.w/2-p.x-p.w/2,dy=r.y+r.h/2-p.y-p.h/2;
    const f=.5/Math.max(Math.abs(dx/p.w),Math.abs(dy/p.h),.001);
    return [p.x+p.w/2+dx*f,p.y+p.h/2+dy*f];
   };
   const [u,v]=edge(a,b),[m,n]=edge(b,a),mid=(u+m)/2;
   return `<path data-id="${esc(i.id)}" d="M${u} ${v} C${mid} ${v} ${mid} ${n} ${m} ${n}" stroke="${color(i.color)}" stroke-width="${+i.width||4}" fill="none" marker-end="url(#wb-tip)"/>`;
  }
  let editing=null;
  const itemKey=name=>name.trim().replace(/\s+/g,' ').toLowerCase();
  let catalog,byName;
  function bodyText(i){
   if(!i.body)return '';
   if(i.kind!=='List')return esc(i.body);
   if(!byName||catalog!==state.data?.items){
    catalog=state.data?.items;
    byName=new Map((catalog||[]).map(item=>[itemKey(item.name),item]));
   }
   return i.body.split('\n').map(line=>{
    const name=itemKey(line);
    if(!name)return '<div class="wb-list-row"></div>';
    const item=byName.get(name),url=item&&imageUrl(item);
    const photo=url?`<img src="${esc(url)}" alt="" draggable="false" loading="lazy" decoding="async">`:'';
    return `<div class="wb-list-row"><span aria-hidden="true">${photo}&#10003;</span><div>${esc(line.trim())}</div></div>`;
   }).join('');
  }
  world.addEventListener('error',e=>{
   if(e.target.matches?.('.wb-list-row img'))e.target.remove();
  },true);
  function refreshListPhotos(){
   for(const body of world.querySelectorAll('[data-body]')){
    const item=get(body.closest('[data-id]').dataset.id);
    if(item?.kind!=='List'||body===editing)continue;
    const markup=bodyText(item);
    if(body.innerHTML!==markup)body.innerHTML=markup;
   }
  }
  function inlineEdit(i,body){
   if(editing===body)return;
   view.focus();
   editing=body;selected=i.id;
   for(const card of world.querySelectorAll('article'))card.classList.toggle('selected',card.dataset.id===selected);
   tools();
   const input=document.createElement('textarea');
   input.value=i.body||'';input.maxLength=4000;
   input.placeholder=i.image?'Add caption':i.kind==='List'?'One item per line':'Add notes';
   input.setAttribute('aria-label',(i.title||i.kind)+' text');
   let recorded=false;
   input.oninput=()=>{
    if(!recorded){checkpoint();recorded=true}
    i.body=input.value;changed(false);
   };
   input.onblur=()=>{
    editing=null;body.innerHTML=bodyText(i);
   };
   input.onkeydown=e=>{if(e.key==='Escape'||(e.key==='Enter'&&(e.ctrlKey||e.metaKey))){e.stopPropagation();input.blur()}};
   body.replaceChildren(input);input.focus({preventScroll:true});
  }
  function card(i){
   if(i.kind==='Arrow')return '';
   const drawing=i.kind==='Pen',group=i.kind==='Group';
   const style=`left:${+i.x}px;top:${+i.y}px;width:${+i.w}px;height:${+i.h}px;--ink:${color(i.color)}`;
   const text=bodyText(i);
   return `<article data-id="${esc(i.id)}" style="${style}" class="${i.image?'with-photo ':''}${selected===i.id?'selected ':''}${drawing?'stroke':group?'frame':'card'}">
    ${drawing?`<svg width="100%" height="100%" viewBox="0 0 ${+i.w} ${+i.h}"><polyline points="${esc(i.points)}" stroke="${color(i.color)}" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="${+i.width}"/></svg>`:
     `<b>${esc(i.title||i.kind)}</b>${i.image?`<div class="wb-photo"><img draggable="false" alt="Reference" data-image="${esc(i.image)}">${(i.pins||[]).map((p,n)=>`<button data-pin="${n}" title="${esc(p.text)}" style="left:${+p.x}%;top:${+p.y}%">${n+1}</button>`).join('')}</div>`:''}${group?'':`<div class="wb-text" data-body>${text}</div>`}
     ${admin?'<i class="wb-size"></i>':''}`}</article>`;
  }
  const pointer=q('.wb-pointer');
  function cursor(e){
   if(e){
    const p=point(e);
    pointer.style.left=(x+zoom*(placing?round(p.x):p.x))+'px';
    pointer.style.top=(y+zoom*(placing?round(p.y):p.y))+'px';
   }
   const diameter=tool==='Erase'?2*radius:width;
   pointer.style.width=zoom*(placing?(placing.w||256):diameter)+'px';
   pointer.style.height=zoom*(placing?(placing.h||160):diameter)+'px';
   pointer.style.color=placing?.color||ink;
   pointer.textContent=placing?.title||'';
  }
  q('.wb-tools').oninput=e=>{
   if(e.target.type!=='range')return;
   const n=Number(e.target.value);
   if(tool==='Erase')radius=n;
   if(tool==='Pen')width=n;
   if(tool==='Arrow')arrowWidth=n;
   e.target.nextElementSibling.textContent=n+' px';cursor();
  };
  // Clip each line segment against the eraser circle, retaining both outside pieces.
  function clipStroke(i,p){
   const r=radius+i.width/2;
   if(i.kind!=='Pen'||p.x+r<i.x||p.y+r<i.y||p.x-r>i.x+i.w||p.y-r>i.y+i.h)return [i];
   const pts=i.points.split(' ').map(pair=>pair.split(',').map(Number));
   const parts=[];let run=[],cut=false;
   function finish(){if(run.length>1)parts.push(run);run=[]}
   for(let j=1;j<pts.length;j++){
    const [a,b]=pts[j-1],dx=pts[j][0]-a,dy=pts[j][1]-b,len=dx*dx+dy*dy;
    if(!len)continue;
    const u=p.x-i.x-a,v=p.y-i.y-b,t=(u*dx+v*dy)/len;
    const half=Math.sqrt(Math.max(0,(r*r-(u-t*dx)**2-(v-t*dy)**2)/len));
    const start=Math.max(0,t-half),end=Math.min(1,t+half);
    if(!run.length)run.push([a,b]);
    if(end<=start){run.push(pts[j]);continue}
    cut=true;
    if(start>0)run.push([a+dx*start,b+dy*start]);
    finish();
    if(end<1)run.push([a+dx*end,b+dy*end],pts[j]);
   }
   if(!cut)return [i];
   finish();
   return parts.map(part=>{
    const xs=part.map(t=>t[0]),ys=part.map(t=>t[1]),l=Math.min(...xs)-i.width,t=Math.min(...ys)-i.width;
    return {...i,id:uid(),x:i.x+l,y:i.y+t,w:Math.max(...xs)-l+i.width,h:Math.max(...ys)-t+i.width,
     points:part.map(([a,b])=>[+(a-l).toFixed(2),+(b-t).toFixed(2)].join(',')).join(' ')};
   });
  }
  function eraseTo(p){
   const g=gesture,dx=p.x-g.p.x,dy=p.y-g.p.y;
   let dirty=false;
   const count=Math.max(1,Math.min(256,Math.ceil(Math.hypot(dx,dy)/radius)));
   for(let n=1;n<=count;n++){
    const center={x:g.p.x+dx*n/count,y:g.p.y+dy*n/count};
    const next=items().flatMap(i=>{
     const fragments=clipStroke(i,center);
     if(fragments[0]!==i)dirty=true;
     return fragments;
    });
    if(dirty&&!g.moved){checkpoint();g.moved=true;selected=null}
    if(dirty)doc.items=next;
   }
   g.p=p;if(dirty)paint();
  }
  function tools(){
   const toolbar=q('.wb-tools');
   toolbar.hidden=!admin||!doc;if(toolbar.hidden)return;
   const i=get(selected);
   view.dataset.tool=tool;
   const size=tool==='Pen'?width:tool==='Erase'?radius:tool==='Arrow'?arrowWidth:0;
   const group=names=>'<div>'+names.map(k=>button(k,k)).join('')+'</div>';
   toolbar.innerHTML=group(['Select','Pan'])+group(['Note','List','Image','Group'])+
    group(['Arrow','Pen','Pin','Erase'])+group(['Undo','Redo','Snap','Paste'])+
    (placing?button('Cancel','Cancel placement'):'')+
    (size?`<div class="wb-options">${tool==='Erase'?'':colors.map(c=>button(c,`<i style="background:${c}"></i>`,'Color '+c)).join('')}
      <label>${tool==='Erase'?'Radius':'Width'} <input type="range" min="1" max="${tool==='Erase'?100:tool==='Pen'?40:12}" value="${size}"><span>${size} px</span></label></div>`:'')+
    (i&&tool==='Select'?group([...(!['Arrow','Pen'].includes(i.kind)?['Edit']:[]),...(i.kind!=='Arrow'?['Copy']:[]),'Delete']):'');
   cursor();
   for(const el of toolbar.querySelectorAll('button'))el.classList.toggle('chosen',[tool,ink,snap?'Snap':''].includes(el.dataset.w));
  }
  function paint(){
   tools();
   world.innerHTML=`<svg class="wb-lines"><defs><marker id="wb-tip" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#bc97ff"/></marker></defs>${items().filter(i=>i.kind==='Arrow').map(line).join('')}</svg>`+items().map(card).join('');
   world.querySelectorAll('img[data-image]').forEach(loadImage);
   view.dataset.empty=!doc?(admin?'Create a board to get started':'No published boards yet'):!items().length?(admin?'Add a note or drop an image here':'Empty board'):'';
   transform();
  }
  function remove(key){
   const target=get(key);
   if(!target)return;
   const ids=new Set([key]);
   if(target.kind==='Group')for(const child of contents(target))ids.add(child.id);
   edit(()=>{
    doc.items=items().filter(i=>![i.id,i.from,i.to,i.anchor].some(id=>ids.has(id)));
    selected=source=null;
   });
  }
  // Drag, copy and delete use the same group boundaries.
  function contents(frame){
   const children=boxes().filter(t=>t.id!==frame.id&&t.x>=frame.x&&t.y>=frame.y&&
    t.x+t.w<=frame.x+frame.w&&t.y+t.h<=frame.y+frame.h);
   const ids=new Set(children.map(t=>t.id));
   return boxes().filter(t=>ids.has(t.id)||ids.has(t.anchor));
  }
  function copyCard(i){
   const children=i.kind==='Group'?contents(i):items().filter(t=>t.anchor===i.id);
   const ids=new Set([i.id,...children.map(t=>t.id)]);
   const links=items().filter(t=>t.kind==='Arrow'&&ids.has(t.from)&&ids.has(t.to));
   clipboard={board:id,rows:clone([i,...children,...links]),count:0};
  }
  function duplicate(){
   if(!clipboard||!admin||!doc||placing||gesture)return;
   const rows=clone(clipboard.rows),first=rows[0],group=first.kind==='Group';
   const ids=new Map(rows.map(t=>[t.id,uid()]));
   const n=++clipboard.count;
   let dx=32*n,dy=dx;
   if(group){
    // Keep the copy clear of existing cards so dragging it cannot pick up originals.
    dx=clipboard.board===id?(first.w+32)*n:0;dy=0;
    for(const box of boxes().sort((a,b)=>a.x-b.x)){
     if(box.y+box.h<=first.y||box.y>=first.y+first.h)continue;
     if(box.x<first.x+dx+first.w&&box.x+box.w>first.x+dx)dx=box.x+box.w+32-first.x;
    }
   }
   for(const t of rows){
    t.id=ids.get(t.id);
    if(t.kind==='Arrow'){t.from=ids.get(t.from);t.to=ids.get(t.to)}
    else{t.x+=dx;t.y+=dy}
    if(t.anchor){if(ids.has(t.anchor))t.anchor=ids.get(t.anchor);else delete t.anchor}
   }
   selected=first.id;tool='Select';source=null;
   if(group){x=(view.clientWidth-first.w*zoom)/2-first.x*zoom;y=(view.clientHeight-first.h*zoom)/2-first.y*zoom}
   edit(()=>doc.items.push(...rows));
  }
  function find(){
   const a=boxes().filter(i=>[i.title,i.kind==='Group'?'':i.body,...(i.pins||[]).map(p=>p.text)].join(' ').toLowerCase().includes(query));
   if(!a.length)return hint('No matches');
   const i=a[match++%a.length];selected=i.id;zoom=1;x=view.clientWidth/2-i.x-i.w/2;y=view.clientHeight/2-i.y-i.h/2;paint();hint(a.length+' matches');
  }
  q('input[type=search]').oninput=e=>{query=e.target.value.toLowerCase();match=0};
  q('input[type=search]').onkeydown=e=>{if(e.key==='Enter')find()};
  q('input[type=file]').onchange=e=>{upload(e.target.files[0]).catch(fail);e.target.value=''};
  async function action(a){
   if(a==='close')return dialog.close();
   if(placing&&['Note','List','Group','Image','Undo','Redo','Paste','new'].includes(a)){placing=null;tool='Select';hint('');paint()}
   if(a==='sidebar'){root.classList.toggle('fold');return}
   if(a==='full'){root.classList.toggle('wide');return}
   if(a==='map'){map.classList.toggle('off');return}
   if(a==='fit')return fit();
   if(a==='in'||a==='out')return scale(a==='in'?1.2:1/1.2);
   if(a==='find')return find();
   if(a.startsWith('open/')){if(window.innerWidth<=800)root.classList.add('fold');return open(a.slice(5))}
   if(!admin||loading||gesture)return;
   if(a==='new'){await save();return titleForm(true)}
   if(!doc)return;
   const i=get(selected);
   if(a==='reload')return popup('Discard unsaved changes?', 'Reload the saved board?',()=>{s.dirty=false;clearTimeout(s.timer);if(id)open(id).catch(fail);else{doc=null;paint();sidebar()}});
   if(a==='copyboard')return save(false,true);
   if(a==='save'||a==='publish')return save(a==='publish');
   if(a==='rename')return titleForm(false);
   if(a==='delete-board')return confirmBoardDeletion();
   if(a==='Copy'&&i){copyCard(i);view.focus();return hint('Copied')}
   if(a==='Paste')return duplicate();
   if(a==='Image')return q('input[type=file]').click();
   if(['Note','List','Group'].includes(a))return editCard({kind:a,title:a,...(a==='Group'?{w:480,h:352}:{})},true);
   if(a==='Delete'&&i)return remove(i.id);
   if(a==='Edit'&&i&&!['Pen','Arrow'].includes(i.kind))return editCard(i);
   if(a==='Undo'||a==='Redo'){
    const [from,to]=a==='Undo'?[history,future]:[future,history];
    if(from.length){to.push(doc);doc=from.pop();selected=source=null;changed();sidebar()}return;
   }
   if(colors.includes(a)){ink=a;if(i&&tool==='Select')edit(()=>i.color=a)}
   if(a==='Snap')snap=!snap;
   if(a==='Cancel'){placing=null;tool='Select';hint('');paint();return}
   if(['Select','Pan','Arrow','Pin','Pen','Erase'].includes(a)){
    placing=null;tool=a;source=null;hint(({Arrow:'Choose two cards to connect',Pin:'Click a spot on an image',Erase:'Drag to erase ink ? Click a pin or arrow to remove it'})[a]||'');
   }
   tools();view.focus();
  }
  root.onclick=e=>{const el=e.target.closest('[data-w]');if(el)action(el.dataset.w).catch(fail)};
  view.onpointerdown=e=>{
   if(!doc||loading||gesture||e.button>1)return;
   cursor(e);
   const el=e.target.closest('[data-id]'),i=get(el?.dataset.id),p=point(e);
   if(admin&&placing&&e.button===0){
    const card=placing;placing=null;hint('');
    add(card.kind,{...card,x:round(p.x),y:round(p.y)});
    return;
   }
   if(e.target.dataset.pin!==undefined&&i&&tool!=='Pen'){
    const pin=i.pins[+e.target.dataset.pin];
    if(admin&&tool==='Erase')edit(()=>i.pins.splice(+e.target.dataset.pin,1));
    else popup('Pin '+(+e.target.dataset.pin+1),`<p>${esc(pin.text)}</p>`);return;
   }
   if(admin&&tool==='Select'&&e.button===0&&i){
    const body=e.target.closest('[data-body]');
    if(body&&i.kind!=='Group'){if(editing!==body){e.preventDefault();inlineEdit(i,body)}return}
   }
   view.focus();
   let mode='pan';
   if(admin&&e.button===0&&tool!=='Pan'){
    if(tool==='Pen')mode='draw';
    else if(tool==='Erase'){if(i?.kind==='Arrow')return remove(i.id);mode='erase'}
    else if(tool==='Arrow'){
     if(!i||['Arrow','Pen'].includes(i.kind))return;
     if(source&&source!==i.id&&get(source)){add('Arrow',{from:source,to:i.id,width:arrowWidth});source=null;hint('')}
     else{selected=source=i.id;paint();hint('Choose the destination card')}return;
    }else if(tool==='Pin'){
     const photo=e.target.closest('.wb-photo');if(!photo||!i)return;
     const r=photo.getBoundingClientRect(),px=(e.clientX-r.left)*100/r.width,py=(e.clientY-r.top)*100/r.height;
     popup('Image pin','<input required maxlength="300" name="text" placeholder="Pin note">',f=>edit(()=>(i.pins??=[]).push({x:px,y:py,text:f.get('text')})));return;
    }else if(i&&i.kind!=='Arrow'){
     if(e.target.closest('.wb-size'))mode='resize';
     else if(e.target.closest('b')||i.kind==='Pen')mode='move';
     else {selected=i.id;paint();return}
    }
   }
   gesture={mode,p,i,cx:e.clientX,cy:e.clientY,x,y,orig:i&&{...i},points:[p],pid:e.pointerId};
   view.setPointerCapture(e.pointerId);
   if(mode==='erase')eraseTo(p);
   if(mode==='draw'){
    const path=document.createElementNS('http://www.w3.org/2000/svg','polyline');
    path.setAttribute('stroke',ink);path.setAttribute('fill','none');path.setAttribute('stroke-width',width);
    path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');
    q('.wb-lines').style.zIndex=4;q('.wb-lines').append(path);gesture.path=path;
   }
  };
  view.onpointermove=e=>{
   cursor(e);
   const g=gesture;if(!g||g.pid!==e.pointerId)return;
   if(g.mode==='erase')return eraseTo(point(e));
   const dx=e.clientX-g.cx,dy=e.clientY-g.cy;
   if(!g.moved&&g.mode!=='draw'&&Math.hypot(dx,dy)<4)return;
   const p=point(e),i=g.i,o=g.orig;
   if(g.mode==='draw'&&p.x===g.points.at(-1).x&&p.y===g.points.at(-1).y)return;
   if(!g.moved&&g.mode!=='pan'){checkpoint();selected=i?.id}
   g.moved=true;
   if(g.mode==='pan'){const k=view.clientWidth/view.getBoundingClientRect().width;x=g.x+dx*k;y=g.y+dy*k;transform();return}
   if(g.mode==='draw'){
    if(g.points.length<2000)g.points.push(p);
    g.path.setAttribute('points',g.points.map(t=>t.x+','+t.y).join(' '));return;
   }
   if(g.mode==='resize'){
    const w=Math.max(128,round(o.w+p.x-g.p.x)),h=i.image?40+(o.h-40)*w/o.w:Math.max(80,round(o.h+p.y-g.p.y));
    for(const part of items().filter(t=>t.anchor===i.id)){
     const ratio=w/i.w;
     part.x=i.x+(part.x-i.x)*ratio;part.y=i.y+40+(part.y-i.y-40)*ratio;
     part.w*=ratio;part.h*=ratio;
     part.points=part.points.replace(/[0-9.]+/g,n=>String(+n*ratio));
    }
    i.w=w;i.h=h;
   }
   else{
    const nx=round(o.x+p.x-g.p.x),ny=round(o.y+p.y-g.p.y);
    if(i.image){
     for(const part of items().filter(t=>t.anchor===i.id)){part.x+=nx-i.x;part.y+=ny-i.y}
    }
    if(i.kind==='Group'){
     g.inside??=contents(o);
     for(const child of g.inside){child.x+=nx-i.x;child.y+=ny-i.y}
    }
    i.x=nx;i.y=ny;
   }
   paint();
  };
  view.onpointerup=view.onpointercancel=e=>{
   const g=gesture;if(!g||g.pid!==e.pointerId)return;if(g.mode==='erase'&&e.type==='pointerup')eraseTo(point(e));gesture=null;
   const i=g.i;
   if(g.mode==='erase'){if(g.moved)changed();return}
   if(g.mode==='draw'&&!g.moved){checkpoint();g.moved=true;g.points.push({...g.p,x:g.p.x+.01})}
   if(g.mode==='draw'&&e.type==='pointerup')g.points.push(point(e));
   if(g.moved&&g.mode==='draw'){
    selected=null;
    const xs=g.points.map(t=>t.x),ys=g.points.map(t=>t.y),l=Math.min(...xs)-width,t=Math.min(...ys)-width;
    doc.items.push({kind:'Pen',anchor:i?.image?i.id:null,id:uid(),x:l,y:t,w:Math.max(...xs)-l+width,h:Math.max(...ys)-t+width,color:ink,width,points:g.points.map(a=>(a.x-l)+','+(a.y-t)).join(' ')});
   }
   if(g.moved&&g.mode!=='pan')return changed();
   if(!g.moved&&tool!=='Pan'){
    const again=selected===i?.id;
    selected=i?.id;paint();
    if(admin&&tool==='Select'&&again&&i&&!['Arrow','Pen'].includes(i.kind))editCard(i);
   }
  };
  view.ondblclick=e=>{const i=get(e.target.closest('[data-id]')?.dataset.id);if(admin&&i&&e.target.closest('b')&&tool==='Select'&&!dialog.open&&!['Arrow','Pen'].includes(i.kind))editCard(i)};
  view.onwheel=e=>{const body=e.target.closest('[data-body]');
   if(e.target.closest('textarea')||body&&body.scrollHeight>body.clientHeight)return;e.preventDefault();scale(e.deltaY>0?.9:1/.9)};
  view.ondragover=e=>e.preventDefault();
  view.ondrop=e=>{e.preventDefault();e.stopPropagation();if(admin&&doc&&!placing)upload(e.dataTransfer.files[0],point(e)).catch(fail)};
  root.onkeydown=e=>{
   if(e.key==='Escape'&&!dialog.open){if(placing)return action('Cancel');root.classList.remove('wide')}
   if(!admin||!doc||loading||gesture||placing||dialog.open||e.target.matches('input,textarea'))return;
   const k=e.key.toLowerCase(),i=get(selected);

   if(!e.ctrlKey&&!e.metaKey)return;
   if(k==='c'&&i&&i.kind!=='Arrow')copyCard(i)
   if(k==='z'||k==='y'){e.preventDefault();action(k==='y'||e.shiftKey?'Redo':'Undo').catch(fail)}
  };
  s.deleteSelection=e=>{
   if(!admin||!doc||editing||gesture||placing||loading||dialog.open||e.repeat||e.defaultPrevented||
    e.target.closest?.('input,textarea,select,[contenteditable]')||document.querySelector('#modal-root .modal'))return;
   if(get(selected)){e.preventDefault();remove(selected)}
  };
  root.oncopy=e=>{
   if(admin&&clipboard&&get(selected)&&!editing&&!dialog.open&&!e.target.matches('input,textarea')){
    e.preventDefault();e.clipboardData?.setData('text/plain',clipboard.rows[0].title||clipboard.rows[0].kind);
   }
  };
  s.paste=e=>{
   if(!admin||!doc||loading||gesture||placing||dialog.open||e.target.matches('input,textarea')||document.querySelector('#modal-root .modal'))return;
   const file=e.clipboardData.files[0];
   if(file)upload(file).catch(fail);else duplicate();
  };
  sidebar();tools();return s;
 }
 document.addEventListener('keydown',e=>{
  if(e.key==='Delete'&&state.section==='whiteboard'&&session?.scope===tabCacheScope())session.deleteSelection(e);
 });
 document.addEventListener('paste',e=>{if(state.section==='whiteboard'&&session?.scope===tabCacheScope())session.paste(e)});
 window.addEventListener('beforeunload',e=>{if(session?.dirty){e.preventDefault();e.returnValue=''}});
 return {mount,reset,flush:()=>session?.save(),index:()=>session?.index,
  async refresh(shared){if(session?.scope!==tabCacheScope()){reset();render();return}await session.refresh(shared)}};
})();
