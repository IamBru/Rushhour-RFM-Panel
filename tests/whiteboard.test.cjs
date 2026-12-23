const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../whiteboard.js'),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function board(admin=true,initial){
 const events={};
 const nodes={},calls=[],timers=new Map();
 function node(name){return nodes[name]??={style:{},dataset:{},children:[],clientWidth:800,clientHeight:600,
  addEventListener(){},querySelector:node,querySelectorAll:()=>[],classList:{add(){},toggle(){}},focus(){},remove(){},append(){},setAttribute(){},
  close(){this.open=false},showModal(){this.open=true},setPointerCapture(){},
  getBoundingClientRect:()=>({left:0,top:0,width:800,height:600})}}
 const ctx={window:{addEventListener(){}},document:{createElementNS:(_,key)=>node(key),createElement:node,querySelector:()=>null,addEventListener(k,fn){events[k]=fn}},
 state:{mode:'cloud',roomId:'r',section:'whiteboard'},isAdmin:()=>admin,tabCacheScope:()=>String(admin),
 esc:v=>String(v??''),uid:()=>String(Math.random()),syncHealth(){},
 setTimeout(fn){timers.set(fn,fn);return fn},clearTimeout(fn){timers.delete(fn)},
 FormData:class {get(k){return k==='title'?'Example':k==='color'?'#6addbb':'Sample'}},
 rpc:async(name,args)=>{
  calls.push({name,args});
  if(name==='get_boards')return args.p_id?{revision:'2',data:{title:'Example',items:initial||[]}}:{revision:'a',data:admin&&!initial?[]:[{id:'a',version:2,title:'Example'}]};
  return {id:'a',version:calls.length,published:args.p_publish?calls.length:null};
 }};
 vm.runInNewContext(source,ctx);
 const api=ctx.window.Whiteboard;
 api.mount({append(){}});
 const click=async w=>{nodes.section.onclick({target:{closest:()=>({dataset:{w}})}});await tick()};
 const submit=()=>nodes.form.onsubmit({preventDefault(){},target:{}});
 const pointer=(x=120,y=100)=>({clientX:x,clientY:y,button:0,pointerId:1,target:{dataset:{},closest:()=>null}});
 const place=()=>{
  const view=nodes['.wb-view'];view.onpointerdown(pointer());
  assert.equal(nodes.dialog.open,false);
  const id=nodes['.wb-world'].innerHTML.match(/<article data-id="([^"]+)/)[1];
  const body={replaceChildren(el){this.input=el}};
  view.onpointerdown({...pointer(),preventDefault(){},target:{dataset:{},closest:k=>k==='[data-id]'?{dataset:{id}}:k==='[data-body]'?body:null}});
  body.input.value='Sample';body.input.oninput();body.input.onblur();
 };
 return {ctx,nodes,api,calls,click,submit,timers,place,pointer,events};
}
test('admin starts empty, autosaves a draft and publishes explicitly with version checks',async()=>{
 const f=board();await tick();await f.click('new');f.submit();await tick();
 assert.equal(f.calls[1].args.p_publish,false);assert.equal(f.calls[1].args.p_doc.items.length,0);
 await f.click('Note');f.submit();f.place();await tick();
 assert.equal(f.timers.size,1);await [...f.timers.values()][0]();
 assert.equal(f.calls.at(-1).args.p_doc.items[0].body,'Sample');
 await f.click('Copy');await f.click('Paste');await f.click('Undo');await f.api.flush();
 assert.equal(f.calls.at(-1).args.p_doc.items.length,1);
 await f.click('Redo');await f.click('publish');
 assert.equal(f.calls.at(-1).args.p_doc.items.length,2);
 assert.equal(f.calls.at(-1).args.p_publish,true);assert.equal(f.calls.at(-1).args.p_version,4);
});
test('member controls cannot save and repeated index reads reuse the selected document',async()=>{
 const f=board(false);await tick();await f.click('new');await f.click('publish');await f.api.refresh();
 assert.equal(f.nodes['.wb-tools'].hidden,true);
 assert.deepEqual(f.calls.map(c=>c.name),['get_boards','get_boards','get_boards']);
 assert.equal(f.calls.at(-1).args.p_revision,'a');
});
test('conflict preserves unsaved edits until the admin saves a copy',async()=>{
 const f=board();await tick();await f.click('new');f.submit();await tick();
 await f.click('List');f.submit();f.place();
 const rpc=f.ctx.rpc;f.ctx.rpc=async()=>{throw Error('Board changed elsewhere')};
 await f.click('save');assert.match(f.nodes['.wb-main>header small'].innerHTML,/Save a copy/);
 f.ctx.rpc=rpc;await f.click('copyboard');
 assert.equal(f.calls.at(-1).args.p_id,null);assert.equal(f.calls.at(-1).args.p_doc.items[0].kind,'List');
});
test('session reset cancels outstanding draft timers',async()=>{
 const f=board();await tick();await f.click('new');f.submit();await tick();
 await f.click('Note');f.submit();f.place();f.api.reset();assert.equal(f.timers.size,0);
});

test('arrows connect two chosen cards and deleting an endpoint removes its link',async()=>{
 const f=board();await tick();await f.click('new');f.submit();await tick();
 for(const kind of ['Note','List']){await f.click(kind);f.submit();f.place()}
 await f.api.flush();
 const [a,b]=f.calls.at(-1).args.p_doc.items;
 await f.click('Arrow');
 const view=f.nodes['.wb-view'];
 for(const item of [a,b])view.onpointerdown({clientX:1,clientY:2,button:0,target:{dataset:{},closest:()=>({dataset:{id:item.id}})}});
 await f.api.flush();
 const link=f.calls.at(-1).args.p_doc.items[2];
 assert.equal(link.from,a.id);assert.equal(link.to,b.id);
 const event={clientX:1,clientY:2,pointerId:1,button:0,target:{dataset:{},closest:k=>k==='[data-id]'?{dataset:{id:a.id}}:null}};
 view.onpointerdown(event);view.onpointerup(event);await f.click('Delete');await f.api.flush();
 assert.deepEqual(Array.from(f.calls.at(-1).args.p_doc.items,i=>i.id),[b.id]);
});

test('choosing a color and title does not create a card until placed',async()=>{
 const f=board();await tick();await f.click('new');f.submit();await tick();
 await f.click('Note');f.submit();assert.equal(f.nodes['.wb-view'].dataset.tool,'Place');
 await f.api.flush();assert.equal(f.calls.length,2);
 await f.click('Cancel');await f.click('List');f.submit();f.place();await f.api.flush();
 const cards=f.calls.at(-1).args.p_doc.items;
 assert.equal(cards.length,1);assert.equal(cards[0].color,'#6addbb');assert.equal(cards[0].title,'Example');
 assert.equal(cards[0].x,16);assert.equal(cards[0].body,'Sample');
});
test('adjustable pen and circular eraser split a long segment and undo in one step',async()=>{
 const f=board();await tick();await f.click('new');f.submit();await tick();
 const view=f.nodes['.wb-view'],size=n=>f.nodes['.wb-tools'].oninput({target:{type:'range',value:n,nextElementSibling:{}}});
 await f.click('Pen');size(10);view.onpointerdown(f.pointer(150,150));view.onpointermove(f.pointer(550,150));view.onpointerup(f.pointer(550,150));
 await f.click('Erase');size(30);view.onpointerdown(f.pointer(300,170));view.onpointermove(f.pointer(350,170));view.onpointerup(f.pointer(350,170));
 await f.api.flush();const parts=f.calls.at(-1).args.p_doc.items;
 assert.equal(parts.length,2);assert.equal(parts[0].width,10);assert.ok(parts[1].x-parts[0].x-parts[0].w>60);
 await f.click('Undo');await f.api.flush();assert.equal(f.calls.at(-1).args.p_doc.items.length,1);
});

test('groups have no text editor and their header moves the frame',async()=>{
 const f=board();await tick();await f.click('new');f.submit();await tick();
 await f.click('Group');f.submit();f.nodes['.wb-view'].onpointerdown(f.pointer());
 assert.doesNotMatch(f.nodes['.wb-world'].innerHTML,/data-body/);await f.click('Edit');
 assert.doesNotMatch(f.nodes.dialog.innerHTML,/textarea/);f.submit();await f.api.flush();
 const before=f.calls.at(-1).args.p_doc.items[0];
 assert.equal(before.body,'');
 const view=f.nodes['.wb-view'];
 const start={...f.pointer(),target:{dataset:{},closest:k=>k==='[data-id]'?{dataset:{id:before.id}}:k==='b'?{}:null}};
 view.onpointerdown(start);view.onpointermove(f.pointer(184,132));view.onpointerup(f.pointer(184,132));
 await f.api.flush();
 const after=f.calls.at(-1).args.p_doc.items[0];
 assert.equal(after.x,before.x+64);assert.equal(after.y,before.y+32);assert.equal(after.body,'');
});

test('group paste remaps contained cards, drawing anchors and internal links in one undo',async()=>{
 const rows=[
  {id:'g',kind:'Group',x:0,y:0,w:500,h:400,title:'Group'},
  {id:'n',kind:'Note',x:20,y:70,w:130,h:100,body:'kept'},
  {id:'p',kind:'Image',x:200,y:60,w:180,h:150,image:'photo',pins:[{x:20,y:30,text:'here'}]},
  {id:'s',kind:'Pen',x:220,y:90,w:40,h:40,points:'2,2 10,10',anchor:'p'},
  {id:'out',kind:'List',x:470,y:100,w:150,h:100},
  {id:'internal',kind:'Arrow',from:'n',to:'p'},
  {id:'external',kind:'Arrow',from:'n',to:'out'}
 ];
 const f=board(true,rows);await tick();
 const v=f.nodes['.wb-view'],e=f.pointer();
 e.target.closest=k=>k==='[data-id]'?{dataset:{id:'g'}}:null;
 v.onpointerdown(e);await f.click('Copy');await f.click('Paste');await f.api.flush();
 const all=f.calls.at(-1).args.p_doc.items;
 assert.equal(all.length,12);
 const [g,n,p,s,link]=all.slice(7);
 assert.notEqual(g.id,'g');assert.equal(n.x-g.x,20);assert.equal(p.y-g.y,60);
 assert.equal(n.body,'kept');assert.equal(p.image,'photo');assert.equal(p.pins[0].text,'here');
 assert.equal(s.anchor,p.id);assert.equal(link.from,n.id);assert.equal(link.to,p.id);
 await f.click('Undo');await f.api.flush();assert.equal(f.calls.at(-1).args.p_doc.items.length,7);
});
test('Delete works after placement and ignores text editing and repeated keypresses',async()=>{
 const f=board();await tick();await f.click('new');f.submit();await tick();
 await f.click('Note');f.submit();f.place();await f.api.flush();
 const key={key:'Delete',target:{closest:()=>null},preventDefault(){}};
 f.events.keydown({...key,target:{closest:()=>true}});f.events.keydown({...key,repeat:true});
 await f.api.flush();assert.equal(f.calls.at(-1).args.p_doc.items.length,1);
 f.events.keydown(key);await f.api.flush();assert.equal(f.calls.at(-1).args.p_doc.items.length,0);
});

test('deleting a board requires confirmation, checks version and clears the last board',async()=>{
 const f=board(true,[]);await tick();
 await f.click('delete-board');assert.match(f.nodes.dialog.innerHTML,/Example/);
 await f.click('close');assert.equal(f.calls.length,2);
 await f.click('delete-board');f.submit();await tick();
 assert.equal(f.calls.at(-1).name,'delete_board');
 assert.deepEqual({...f.calls.at(-1).args},{p_room:'r',p_id:'a',p_version:2});
 assert.equal(f.nodes.strong.textContent,'Whiteboard');
 assert.equal(f.nodes['.wb-tools'].hidden,true);
});
test('members cannot request board deletion and a rejected delete retains the board',async()=>{
 const member=board(false);await tick();await member.click('delete-board');
 assert.doesNotMatch(member.nodes.section.innerHTML,/delete-board/);
 assert.equal(member.calls.length,2);
 const f=board(true,[]);await tick();f.ctx.rpc=async()=>{throw Error('Board changed')};
 await f.click('delete-board');f.submit();await tick();
 assert.equal(f.nodes.strong.textContent,'Example');assert.equal(f.nodes.section.inert,false);
 assert.match(f.nodes['.wb-foot span'].textContent,/Board changed/);
});

test('lists use exact catalog names ignoring case and spacing, falling back to checks',async()=>{
 const f=board(false,[{id:'list',kind:'List',body:'  gas   MASK  \nGas\nArmor\n\nOther',x:0,y:0,w:200,h:200}]);
 f.ctx.state.data={items:[{name:'Gas Mask',image_path:'mask.webp'},{name:'Armor'}]};
 f.ctx.imageUrl=item=>item.image_path||'';
 f.nodes['.wb-world'].querySelectorAll=selector=>selector==='img'?[{dataset:{}}]:[];
 await tick();
 const html=f.nodes['.wb-world'].innerHTML;
 assert.equal(html.match(/<img /g).length,1);
 assert.match(html,/mask.webp/);
 assert.equal(html.match(/&#10003;/g).length,4);
 assert.doesNotMatch(html,/\? Armor/);
 assert.equal(f.calls.length,2);
});

test('group deletion removes enclosed objects, attached ink and links, and undo restores them',async()=>{
 const rows=[
  {id:'g',kind:'Group',x:0,y:0,w:400,h:300},
  {id:'nested',kind:'Group',x:20,y:50,w:300,h:200},
  {id:'photo',kind:'Image',x:50,y:100,w:150,h:100,image:'shared'},
  {id:'ink',kind:'Pen',x:180,y:100,w:250,h:10,anchor:'photo',points:'0,0 250,10'},
  {id:'partial',kind:'Image',x:380,y:50,w:150,h:100,image:'shared'},
  {id:'link',kind:'Arrow',from:'photo',to:'partial'}
 ];
 const f=board(true,rows);await tick();
 const e=f.pointer();e.target.closest=k=>k==='[data-id]'?{dataset:{id:'g'}}:null;
 f.nodes['.wb-view'].onpointerdown(e);
 await f.click('Delete');await f.api.flush();
 assert.deepEqual(structuredClone(f.calls.at(-1).args.p_doc.items),[rows[4]]);
 await f.click('Undo');await f.api.flush();
 assert.deepEqual(structuredClone(f.calls.at(-1).args.p_doc.items),rows);
});
test('only uploaded images with an ID request board image data',async()=>{
 const f=board(false,[{id:'pic',kind:'Image',image:'abc',x:0,y:0,w:200,h:100}]);
 const photo={dataset:{image:'abc'}};
 f.nodes['.wb-world'].querySelectorAll=k=>k==='img[data-image]'?[photo,{dataset:{image:''}}]:[];
 const rpc=f.ctx.rpc;
 f.ctx.rpc=async(name,args)=>{
  if(name==='get_board_image'){f.calls.push({name,args});return 'data:image/webp;base64,UklGRabc'}
  return rpc(name,args);
 };
 await tick();
 assert.deepEqual(f.calls.filter(c=>c.name==='get_board_image').map(c=>c.args.p_image),['abc']);
 assert.match(photo.src,/webp/);
});
