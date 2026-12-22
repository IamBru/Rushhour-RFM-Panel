const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../whiteboard.js'),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function board(admin=true){
 const nodes={},calls=[],timers=new Map();
 function node(name){return nodes[name]??={style:{},dataset:{},children:[],clientWidth:800,clientHeight:600,
  querySelector:node,querySelectorAll:()=>[],classList:{add(){},toggle(){}},focus(){},remove(){},append(){},setAttribute(){},
  close(){this.open=false},showModal(){this.open=true},setPointerCapture(){},
  getBoundingClientRect:()=>({left:0,top:0,width:800,height:600})}}
 const ctx={window:{addEventListener(){}},document:{createElementNS:(_,key)=>node(key),createElement:node,addEventListener(){}},
 state:{mode:'cloud',roomId:'r',section:'whiteboard'},isAdmin:()=>admin,tabCacheScope:()=>String(admin),
 esc:v=>String(v??''),uid:()=>String(Math.random()),syncHealth(){},
 setTimeout(fn){timers.set(fn,fn);return fn},clearTimeout(fn){timers.delete(fn)},
 FormData:class {get(k){return k==='title'?'Example':k==='color'?'#6addbb':'Sample'}},
 rpc:async(name,args)=>{
  calls.push({name,args});
  if(name==='get_boards')return args.p_id?{revision:'2',data:{title:'Example',items:[]}}:{revision:'a',data:admin?[]:[{id:'a',version:2,title:'Example'}]};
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
 return {ctx,nodes,api,calls,click,submit,timers,place,pointer};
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

test('editing card properties preserves inline text and only the header moves a group',async()=>{
 const f=board();await tick();await f.click('new');f.submit();await tick();
 await f.click('Group');f.submit();f.place();await f.click('Edit');
 assert.doesNotMatch(f.nodes.dialog.innerHTML,/textarea/);f.submit();await f.api.flush();
 const before=f.calls.at(-1).args.p_doc.items[0];
 assert.equal(before.body,'Sample');
 const view=f.nodes['.wb-view'];
 const start={...f.pointer(),target:{dataset:{},closest:k=>k==='[data-id]'?{dataset:{id:before.id}}:k==='b'?{}:null}};
 view.onpointerdown(start);view.onpointermove(f.pointer(184,132));view.onpointerup(f.pointer(184,132));
 await f.api.flush();
 const after=f.calls.at(-1).args.p_doc.items[0];
 assert.equal(after.x,before.x+64);assert.equal(after.y,before.y+32);assert.equal(after.body,'Sample');
});
