const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {createRequire} = require("node:module");
const root = path.resolve(__dirname, "..");
const req = createRequire(path.join(process.env.WALLET_UI_DEPS_ROOT || path.join(root, "frontend"), "package.json"));
const {JSDOM} = req("jsdom");
const dom = new JSDOM("<div id='root'></div>", {url: "https://chamaae.example"});
global.window = dom.window;
global.document = dom.window.document;
global.IS_REACT_ACT_ENVIRONMENT = true;
const React = req("react");
const {createRoot} = req("react-dom/client");
const {act} = React;
const h = React.createElement;
let wallet = {mode:"production",available_cents:0,deposit_fee_estimate_cents:99};
let rejected = true;
let requests = [];
const api = {
  get: async () => ({}),
  post: async (url, data) => {
    requests.push({url,data});
    if (rejected) throw {response:{status:409,data:{detail:{code:"insufficient_request_balance",available_cents:0,required_cents:10000}}}};
    return {data:{id:"created"}};
  },
};
const tag = name => ({children, ...props}) => h(name, props, children);
const fragment = ({children}) => children;
const Slot = ({children}) => h("div",null,children);
const mocks = {
  "@tanstack/react-query":{useQuery: ({queryKey}) => ({data: queryKey[0] === "wallet" ? wallet : {branches:[],companies:[]}})},
  "lucide-react":{Loader2:()=>null, Target:()=>null},
  "sonner":{toast:{error:()=>{},success:()=>{}}},
  "@/lib/api":{useApi:()=>api,errMsg:()=>"error"},
  "@/lib/constants":{CATEGORIES:[{slug:"eletricista",label:"Eletricista"}],DEFAULT_POS:{lat:0,lng:0}},
  "@/context/MeContext":{useMe:()=>({me:{user_id:"test",city:"Goiânia"}})},
  "@/components/ui/dialog":{Dialog:({open,children})=>open?children:null,DialogContent:tag("section"),DialogDescription:tag("p"),DialogHeader:Slot,DialogTitle:tag("h2")},
  "@/components/ui/select":{
    Select:({value,onValueChange,children})=>React.Children.toArray(children)[1] && h("select",{value,onChange:e=>onValueChange(e.target.value)},React.Children.toArray(children)[1].props.children),
    SelectTrigger:fragment,SelectValue:()=>null,SelectContent:fragment,SelectItem:({value,children})=>h("option",{value},children),
  },
  "@/components/ui/button":{Button:({variant,...props})=>h("button",props)},
  "@/components/ui/input":{Input:tag("input")},
  "@/components/ui/label":{Label:tag("span")},
  "@/components/ui/textarea":{Textarea:tag("textarea")},
  "@/components/common/ImageUpload":{ImageUpload:()=>null},
  "@/components/map/LocationPicker":{LocationPicker:()=>null},
  "@/components/wallet/ProductionWallet":{__esModule:true,default:({embedded,initialAmount})=>h("div",{id:"mock-pix"},embedded ? initialAmount : "")},
};
const babel = req("@babel/core");
const file = path.join(root, "frontend/src/components/requests/CreateRequestDialog.jsx");
const m = {exports:{}};
vm.runInNewContext(babel.transformSync(fs.readFileSync(file,"utf8"), {
  presets:[[req.resolve("@babel/preset-react"),{runtime:"automatic"}]],
  plugins:[req.resolve("@babel/plugin-transform-modules-commonjs")],configFile:false,babelrc:false
}).code,{module:m,exports:m.exports,require:name=>mocks[name] || req(name)});
const {RequestForm} = m.exports;
const find = name => document.querySelector('[data-testid="'+name+'"]');
const app = createRoot(document.getElementById("root"));
let closed = 0;
const render = ()=>app.render(h(RequestForm,{onClose:()=>closed++}));
const change = (el,value) => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,value);
  el.dispatchEvent(new window.Event(el.tagName === "SELECT" ? "change" : "input",{bubbles:true}));
};
async function test(){
  await act(render);
  await act(()=>change(document.querySelectorAll("select")[2],"until_filled"));
  await act(()=>change(find("request-title-input"),"Vaga de teste"));
  await act(()=>change(find("request-budget-input"),"100"));
  assert.equal(requests.length,0,"Digitar o orçamento não publica nada");
  await act(()=>find("request-submit-button").click());
  assert.equal(requests.length,1);
  assert.match(find("request-top-up-dialog").textContent,/Saldo insuficiente/);
  assert.equal(document.getElementById("mock-pix").textContent,"100,00");
  wallet = {...wallet,available_cents:10000};
  await act(render);
  assert.match(find("request-top-up-dialog").textContent,/Saldo disponível/);
  assert.equal(requests.length,1,"O Pix confirmado não envia uma nova requisição por si só");
  await act(()=>[...find("request-top-up-dialog").querySelectorAll("button")].at(-1).click());
  assert.equal(find("request-title-input").value,"Vaga de teste");
  assert.equal(find("request-budget-input").value,"100");
  rejected = false;
  await act(()=>find("request-submit-button").click());
  assert.equal(requests.length,2);
  assert.equal(requests[1].data.title,"Vaga de teste");
  assert.equal(closed,1);
  await act(()=>app.unmount());
  console.log("Request: explicit publish only, low-balance Pix popup, preserved draft, successful retry");
}
test().catch(e=>{console.error(e);process.exitCode=1;});
