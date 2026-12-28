const path=require("path"),os=require("os"),fs=require("fs");
const R=require("../src/telegram-relay.js");
const {Store}=require("../src/store.js");
let ok=0,fail=0;const check=(l,c,e="")=>{c?(ok++,console.log("PASS",l)):(fail++,console.log("FAIL",l,e));};
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rx-"));
const r=new R.Relay({store:new Store(path.join(dir,"k.json")),token:"1:F",fetch:async()=>({json:async()=>({ok:true})})});
const A="AUR-AAAA-AAAA",B="AUR-BBBB-BBBB",S="s".repeat(40),T="t".repeat(40);
r.register(A,S); r.register(B,T);
r.setPairCode(A,"111111",60000);
r.setPairCode(B,"999999",60000);
const res=r.setPairCode(B,"111111",60000);
check("B is still refused A's code", res.error==="code_collision");
check("and B's OWN code survived the refusal", r._doc().tg_codes["999999"]?.install===B,
      JSON.stringify(r._doc().tg_codes));
check("A's code is untouched too", r._doc().tg_codes["111111"]?.install===A);
const again=r.setPairCode(B,"888888",60000);
check("B can still rotate its own code", again.ok===true && r._doc().tg_codes["888888"]?.install===B);
check("and the old one is retired", r._doc().tg_codes["999999"]===undefined);
check("re-announcing the SAME code for the same install is fine",
      r.setPairCode(B,"888888",60000).ok===true);
console.log(`\n${ok}/${ok+fail}`); process.exit(fail?1:0);
