// Run with node --test panel/test.cjs. No browser, network or personal shelf.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname,"bridge.js"),"utf8");
const origin = "https://desk.example.org", panel = "chrome-extension://example/panel.html";
const id = "a".repeat(64), rev = 4;
const note = "Preserve this fixture note";
const doc = {revision:rev,version:1,items:[{id, title:"Reading", note}],destinations:{other:"omitted"}};

function simulate({url=panel,site=origin,status=200,document=doc}={}) {
  const calls = [];
  let connect, send, disconnected = false, result, locks, onMessage;
  const runtime = {
    id:"example", getURL:file=>"chrome-extension://example/"+file,
    getManifest:()=>({content_scripts:[{matches:[origin+"/"]}]}),
    onConnect:{addListener:fn=>connect=fn}, onMessage:{addListener:fn=>onMessage=fn}
  };
  const port = {
    name:"desk",sender:{id:"example",url},disconnect:()=>disconnected=true,
    onDisconnect:{addListener(){}}, onMessage:{addListener:fn=>send=fn},
    postMessage:message=>result=JSON.parse(JSON.stringify(message))
  };
  const fetch = async (url,options) => {
    calls.push({url,...options});
    return Response.json(document,{status});
  };
  vm.runInNewContext(source, {
    chrome:{runtime},location:new URL(site),fetch,AbortSignal,
    BroadcastChannel:class { constructor() {locks=this;} close() {} },
    addEventListener(){},removeEventListener(){}
  });
  connect?.(port);
  return {calls,ask:async message=>{await send(message);return result;},
    share:(message,sender={id:"example",url:runtime.getURL("worker.js")})=>new Promise(resolve=>{
      const reply=data=>resolve(JSON.parse(JSON.stringify(data)));
      if (!onMessage?.(message,sender,reply)) resolve(null);
    }),
    ready:()=>!!send && !disconnected, lock:()=>locks.onmessage()};
}
test("only the configured top-level desk and packaged panel can connect",()=>{
  for (const site of [origin+"/story",origin+"?other",origin+":8443","https://other.example.org"])
    assert(!simulate({site}).ready());
  for (const url of [origin+"/","chrome-extension://example/other.html"])
    assert(!simulate({url}).ready());
  const a=simulate();
  assert(a.ready());
  a.lock();
  assert(!a.ready());
});
test("revision and filtered shelf travel exclusively over the desk origin",async()=>{
  const a=simulate();
  assert.deepEqual(await a.ask({op:"sync"}),{rev,items:[{id,title:"Reading"}]});
  assert.deepEqual(await a.ask({op:"sync",rev}),{rev});
  assert.deepEqual(a.calls.map(c=>c.url),[origin+"/api/v1/shelf",origin+"/api/v1/revision"]);
  for (const c of a.calls) {
    assert.equal(c.method,"GET");
    assert.equal(c.credentials,"same-origin");
    assert.equal(c.mode,"same-origin");
    assert.equal(c.redirect,"manual");
    assert.equal(c.cache,"no-store");
  }
});
test("Keep preserves notes without forwarding them or replacing a stale revision",async()=>{
  const a=simulate();
  const result=await a.ask({op:"keep",rev,id,note:"ignored"});
  assert.equal(a.calls.length,2);
  assert.equal(a.calls[1].url,origin+"/api/v1/keep");
  assert.deepEqual(JSON.parse(a.calls[1].body),{id,revision:rev,kept:true,note});
  assert(!Object.hasOwn(result.items[0],"note"));
  const b=simulate();
  assert.deepEqual(await b.ask({op:"keep",id,rev:rev-1}),{error:409});
  assert.equal(b.calls.length,1);
  assert.equal(b.calls[0].method,"GET");
});
test("Delete and Undo affect only the specified entry",async()=>{
  const a=simulate();
  for (const op of ["delete","undo"]) {
    await a.ask({op,rev,id,other:"ignored"});
    const last=a.calls.at(-1);
    assert.equal(last.url,origin+"/api/v1/delete");
    assert.equal(last.method,"POST");
    assert.deepEqual(JSON.parse(last.body),{id,revision:rev,deleted:op==="delete"});
  }
});
test("unsupported methods and malformed writes do not make requests",async()=>{
  const a=simulate();
  for (const message of [{op:"refresh",id,rev},{op:"fetch",id,rev,url:origin},{op:"keep",id,rev:-1},
    {op:"delete",id:"bad",rev},{op:"undo",id,rev:"1"}]) assert.deepEqual(await a.ask(message),{error:400});
  assert.equal(a.calls.length,0);
});
test("failed requests never forward bodies or retry automatically",async()=>{
  for (const status of [401,403,409,410,503]) {
    const a=simulate({status});
    assert.deepEqual(await a.ask({op:"delete",id,rev}),{error:status});
    assert.equal(a.calls.length,1);
  }
});

test("only the worker can share a URL and it receives only a bounded receipt",async()=>{
  const message = {op:"share",url:"https://news.example.org/read?a=4",title:"Omitted",extra:"Omitted"};
  for (const status of ["created","existing","received","deleted"]) {
    const a=simulate({document:{id,status,revision:rev,note}});
    assert.deepEqual(await a.share(message),{status});
    assert.equal(a.calls.length,1);
    const request=a.calls[0];
    assert.equal(request.method,"POST");
    assert.equal(request.url,origin+"/api/v1/share");
    assert.equal(request.redirect,"manual");
    assert.equal(request.mode,"same-origin");
    assert.equal(request.cache,"no-store");
    assert.deepEqual(JSON.parse(request.body),{url:message.url});
  }
  const a=simulate();
  for (const sender of [{id:"example",url:panel},{id:"other",url:panel.replace("panel.html","worker.js")},
    {id:"example",url:panel.replace("panel.html","worker.js"),tab:{id:22}}])
    assert.equal(await a.share(message,sender),null);
  assert.deepEqual(await a.ask(message),{error:400});
  assert.equal(await a.share({...message,op:"delete"}),null);
  for (const url of ["file:///dir",null,"https://news.example.org/"+"a".repeat(4096)])
    assert.deepEqual(await a.share({...message,url}),{error:400});
  assert.equal(a.calls.length,0);
  for (const status of [400,401,403,503]) {
    const b=simulate({status});
    assert.deepEqual(await b.share(message),{error:status});
    assert.equal(b.calls.length,1);
  }
  for (const doc of [{id,status:"other",revision:rev},{id,status:"created"},{id:"bad",status:"created",revision:rev}])
    assert.deepEqual(await simulate({document:doc}).share(message),{error:502});
});

const worker = fs.readFileSync(path.join(__dirname,"worker.js"),"utf8");
const page = {url:"https://news.example.org/story",id:9,windowId:2,active:true};
function companion({current=page,desks=[{id:6,url:origin+"/#share"}]}={}) {
  const calls=[],notifications=[],menus=[],queries=[];
  let command,click,installed;
  const chrome={
    sidePanel:{setPanelBehavior(){}},
    runtime:{
      getManifest:()=>({content_scripts:[{matches:[origin+"/"]}]}),
      onInstalled:{addListener:f=>installed=f},
      sendMessage:m=>notifications.push(m)
    },
    action:{setBadgeText(){},setTitle(){}},
    commands:{onCommand:{addListener:f=>command=f}},
    contextMenus:{create:args=>menus.push(args.id),onClicked:{addListener:f=>click=f}},
    tabs:{
      query:async opts=>{queries.push(opts);return desks;},get:async()=>current,
      sendMessage:async (...args)=>{calls.push(args);return {status:"created"};}
    }
  };
  const context = vm.createContext({chrome,URL,setTimeout(){},clearTimeout(){},importScripts(name) {
    assert.equal(name, "links.js");
    vm.runInContext(fs.readFileSync(path.join(__dirname,"..",name),"utf8"),context);
  }});
  vm.runInContext(worker,context);
  installed();
  return {calls,notifications,menus,queries,command,click};
}
const drain=()=>new Promise(resolve=>setImmediate(resolve));
test("only explicit native actions forward the intended URL to the same window",async()=>{
  const a=companion();
  assert.deepEqual(a.menus,["send-page","send-link"]);
  a.command("_execute_action",page);
  a.click({menuItemId:"other"},page);
  a.command("send-page",{...page,incognito:true});
  a.command("send-page",{...page,active:false});
  await drain();
  assert.equal(a.queries.length,0);
  const linkUrl="http://news.example.org/read?a=42#section";
  a.click({menuItemId:"send-link",linkUrl,selectionText:note},page);
  a.command("send-page",{...page,title:note});
  a.click({menuItemId:"send-page",pageUrl:page.url},page);
  await drain();
  assert.deepEqual(JSON.parse(JSON.stringify(a.calls)),[linkUrl,page.url,page.url].map(url=>[6,{op:"share",url},{frameId:0}]));
  assert.equal(a.notifications.length,3);
  for (const query of a.queries) {
    assert.equal(query.windowId,2);
    assert.equal(query.url,origin+"/*");
  }
  assert(!JSON.stringify(a.notifications).includes("example.org"));
});
test("unsafe links, stale navigation, missing access and missing desk cannot publish",async()=>{
  const a=companion();
  for (const linkUrl of [null,"javascript:alert(1)","https://user:pass@example.org","https://host.local/",
      "http://localhost/","https://192.168.0.1/","http://intranet","http://example.org:8000/",
      "https://foo.internal","https://host.test","https://desk.example.org/#share",page.url+"#x=y",
      page.url+"?%74oken=test",page.url+"?return=%3Fsig%3Dtest",page.url+"?key=test",
      page.url+"?password=x",page.url+"?auth=x",page.url+"?%250a",page.url+"/"+"a".repeat(4096)])
    a.click({menuItemId:"send-link",linkUrl},page);
  a.click({menuItemId:"send-page",pageUrl:page.url+"/other"},page);
  a.command("send-page",{...page,pendingUrl:page.url+"/other"});
  await drain();
  assert.equal(a.queries.length,0);
  for (const options of [{desks:[]},{desks:[{id:6,url:origin+"/other"}]},{current:{...page,url:undefined}},
    {current:{...page,active:false}},{current:{...page,url:page.url+"/other"}},{current:{...page,windowId:4}}]) {
    const b=companion(options);
    b.command("send-page",page);
    await drain();
    assert.equal(b.calls.length,0);
    assert.equal(b.notifications.length,1);
  }
});
