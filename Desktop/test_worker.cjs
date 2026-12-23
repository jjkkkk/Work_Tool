// Offline state machine checks with synthetic tabs. Run with node test_worker.cjs.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const event=()=>({addListener(fn){this.fire=fn}});
const base='https://pay.naver.com/order/';
let active=3;
const attached=new Set(),commands=[];
const tabs=[1,2,3].map(id=>({id,windowId:4,status:'complete',url:base+id,
  title:'주문상세',body:'주문상세\n주문번호 12345678'+id+'\n영수증'}));
const port={onMessage:event(),onDisconnect:event()};
const chrome={
  runtime:{onStartup:event(),onInstalled:event(),connectNative:()=>port},
  action:{onClicked:event()},
  tabs:{
    onCreated:event(),onUpdated:event(),onRemoved:event(),
    query:async opt=>opt.active?tabs.filter(t=>t.id===active):tabs,
    get:async id=>tabs.find(t=>t.id===id),
    update:async id=>{active=id}
  },
  scripting:{executeScript:async({target,func})=>{
    const item=tabs.find(t=>t.id===target.tabId);
    const location=new URL(item.url);
    const document={body:{innerText:item.body},querySelectorAll:()=>[]};
    const result=vm.runInNewContext('('+func.toString()+')()',{location,document,URL});
    return [{result,documentId:'doc'+item.id}];
  }},
  debugger:{
    attach:async({tabId})=>attached.add(tabId),
    detach:async({tabId})=>attached.delete(tabId),
    sendCommand:async({tabId},method)=>{commands.push([tabId,method]);return {}}
  }
};
const ctx={chrome,URL,navigator:{userAgent:'Chrome/140'},setTimeout,clearTimeout};
vm.runInNewContext(fs.readFileSync(__dirname+'/Connector/worker.js','utf8'),ctx);
async function request(op,rest={}){
  const response=new Promise(resolve=>port.postMessage=resolve);
  await port.onMessage.fire({op,...rest});
  return response;
}
(async()=>{
  assert.equal((await request('list',{mode:'결의서'})).value.length,0);
  assert.equal((await request('list',{mode:'자동'})).value.length,3);
  await request('begin',{ids:[1]});
  assert.equal((await request('call',{id:2,method:'Page.close'})).error,'auth');
  assert.equal(commands.length,0);
  await request('end');
  await request('begin',{ids:[1]});
  await request('call',{id:1,method:'Page.bringToFront'});
  assert.equal(active,1);
  await request('call',{id:1,method:'Page.captureScreenshot'});
  assert.equal(attached.size,1);
  active=2;
  await request('end',{restore:true});
  assert.equal(active,2);
  assert.equal(attached.size,0);
  await request('begin',{ids:[1,2]});
  tabs[0].body+='\n보호조치';
  assert.equal((await request('pages')).error,'auth');
  assert.equal((await request('call',{id:2,method:'Page.printToPDF'})).error,'auth');
  assert.equal(commands.length,1);
  await request('end');
  console.log('Worker checks passed');
})().catch(e=>{console.error(e);process.exit(1)});
