const FIREBASE_SDK_BASE = "https://www.gstatic.com/firebasejs/10.8.0";
const PUBLIC_FIREBASE_CONFIG = {
  projectId: "gen-lang-client-0050429980",
  appId: "1:430392829983:web:55c08652b088f4f0d18d2a",
  apiKey: "AIzaSyCVj0rHsze4z6hFK6w-xdocbRbytUbKQP8",
  authDomain: "gen-lang-client-0050429980.firebaseapp.com",
  firestoreDatabaseId: "ai-studio-business-d3116d84-5b83-4553-9b41-ce75173d8ffe",
  storageBucket: "gen-lang-client-0050429980.firebasestorage.app",
  messagingSenderId: "430392829983",
  oAuthClientId: "430392829983-iu1u6op4a2lauaakfuu2sce333v66rta.apps.googleusercontent.com"
};
const OperationType = {
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LIST: "list",
  GET: "get",
  WRITE: "write"
};

let firebaseConfig = {};
let app = null, auth = null, db = null, storage = null, provider = null;
let fbCollection = null, fbAddDoc = null, fbDoc = null, fbSetDoc = null, fbDeleteDoc = null, fbUpdateDoc = null, fbOnSnapshot = null, fbQuery = null, fbWhere = null, fbGetDocs = null, fbWriteBatch = null, fbGetDocFromServer = null;
let signInWithPopup = null, signInWithRedirect = null, getRedirectResult = null, signOut = null, fbCreateUserWithEmailAndPassword = null, fbSignInWithEmailAndPassword = null, fbUpdateProfile = null, fbRecaptchaVerifier = null, fbPhoneAuthProvider = null, fbUpdatePhoneNumber = null, fbGoogleAuthProvider = null, fbSignInWithCredential = null;
let ref = null, uploadBytesResumable = null, getDownloadURL = null, deleteObject = null;

function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified
    }
  };
  console.error("Firestore Error:", JSON.stringify(errInfo));
  return error;
}

async function testConnection() {
  if (!db || !fbGetDocFromServer || !fbDoc) return;
  try {
    await fbGetDocFromServer(fbDoc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}

let resolveFirebaseInit = null;
let firebaseInitPromise = new Promise(resolve => { resolveFirebaseInit = resolve; });
let firebaseInitInFlight = null;

async function initFirebaseSdk() {
  if (auth) return true;
  if (firebaseInitInFlight) return firebaseInitInFlight;
  firebaseInitPromise = new Promise(resolve => { resolveFirebaseInit = resolve; });
  firebaseInitInFlight = (async () => {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const configPromise = fetch("/api/firebase-config", { signal: controller.signal })
      .then(r => (r.ok ? r.json() : {}))
      .catch(() => ({}))
      .finally(() => clearTimeout(timer));

    const sdkTimeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Firebase SDK load timeout")), 12000));
    const sdkPromise = Promise.race([
      Promise.all([
        import(`${FIREBASE_SDK_BASE}/firebase-app.js`),
        import(`${FIREBASE_SDK_BASE}/firebase-auth.js`),
        import(`${FIREBASE_SDK_BASE}/firebase-firestore.js`)
      ]),
      sdkTimeout
    ]);

    const loadedConfig = await configPromise;
    firebaseConfig = (loadedConfig && loadedConfig.apiKey) ? loadedConfig : { ...PUBLIC_FIREBASE_CONFIG };

    if (firebaseConfig.apiKey) {
      const [appMod, authMod, fsMod] = await sdkPromise;

      signInWithPopup = authMod.signInWithPopup;
      signInWithRedirect = authMod.signInWithRedirect;
      getRedirectResult = authMod.getRedirectResult;
      signOut = authMod.signOut;
      fbCreateUserWithEmailAndPassword = authMod.createUserWithEmailAndPassword;
      fbSignInWithEmailAndPassword = authMod.signInWithEmailAndPassword;
      fbUpdateProfile = authMod.updateProfile;
      fbRecaptchaVerifier = authMod.RecaptchaVerifier;
      fbPhoneAuthProvider = authMod.PhoneAuthProvider;
      fbUpdatePhoneNumber = authMod.updatePhoneNumber;
      fbGoogleAuthProvider = authMod.GoogleAuthProvider;
      fbSignInWithCredential = authMod.signInWithCredential;

      fbCollection = fsMod.collection;
      fbAddDoc = fsMod.addDoc;
      fbDoc = fsMod.doc;
      fbSetDoc = fsMod.setDoc;
      fbDeleteDoc = fsMod.deleteDoc;
      fbUpdateDoc = fsMod.updateDoc;
      fbOnSnapshot = fsMod.onSnapshot;
      fbQuery = fsMod.query;
      fbWhere = fsMod.where;
      fbGetDocs = fsMod.getDocs;
      fbWriteBatch = fsMod.writeBatch;
      fbGetDocFromServer = fsMod.getDocFromServer;

      app = appMod.initializeApp(firebaseConfig);
      auth = authMod.getAuth(app);
      db = firebaseConfig.firestoreDatabaseId
        ? fsMod.getFirestore(app, firebaseConfig.firestoreDatabaseId)
        : fsMod.getFirestore(app);
      provider = new authMod.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      await Promise.race([
        authMod.setPersistence(auth, authMod.browserLocalPersistence),
        new Promise(resolve => setTimeout(resolve, 2500))
      ]).catch(() => {});

      if (firebaseConfig.oAuthClientId) {
        ensureGisInitialized().catch(() => {});
      }

      getRedirectResult(auth).then(res => {
        let hadRecentRedirect = 0;
        try {
          hadRecentRedirect = Number(sessionStorage.getItem("sera-google-redir-at") || 0);
          sessionStorage.removeItem("sera-google-redir-at");
        } catch {}
        if (res?.user) {
          closeAuthHelpModal();
          maybeCompleteAppLoginFromResult(res).catch(() => {});
        } else if (hadRecentRedirect && Date.now() - hadRecentRedirect < 90000 && !auth.currentUser) {
          setInlineAuthError(t("authRedirectSilentFailed"), true);
          renderGisFallbackButtons(true).catch(() => {});
        }
      }).catch(e => {
        try { sessionStorage.removeItem("sera-google-redir-at"); } catch {}
        const info = describeAuthError(e);
        setInlineAuthError(info.summary, true);
        renderGisFallbackButtons(true).catch(() => {});
        openAuthHelpModal(e);
      });
      authMod.onAuthStateChanged(auth, async fbUser => {
        authInitialSettled = true;
        if (fbUser) {
          workspaceUser = null;
          setWorkspaceSessionToken("");
          handleAuthState(fbUser);
          return;
        }
        if (!currentUser || !currentUser.workspaceAuth) {
          const restored = await restoreWorkspaceSession();
          if (!restored) handleAuthState(null);
        }
      });
    }
  } catch (err) {
    console.warn("Firebase SDK initialization deferred/skipped:", err?.message || err);
  } finally {
    if (!auth) authInitialSettled = true;
    resolveFirebaseInit?.();
    firebaseInitInFlight = null;
  }
  return Boolean(auth);
  })();
  return firebaseInitInFlight;
}
async function ensureFirebaseAuthReady() {
  if (auth) return true;
  await initFirebaseSdk().catch(() => false);
  if (!auth) await initFirebaseSdk().catch(() => false);
  return Boolean(auth);
}
let firebaseStoragePromise=null;
async function ensureFirebaseStorage(){
 if(storage&&ref&&uploadBytesResumable&&getDownloadURL&&deleteObject)return true;
 if(firebaseStoragePromise)return firebaseStoragePromise;
 firebaseStoragePromise=(async()=>{
  await ensureFirebaseAuthReady().catch(()=>false);
  if(!app)return false;
  const stMod=await import(`${FIREBASE_SDK_BASE}/firebase-storage.js`);
  ref=stMod.ref; uploadBytesResumable=stMod.uploadBytesResumable;
  getDownloadURL=stMod.getDownloadURL; deleteObject=stMod.deleteObject;
  storage=stMod.getStorage(app);
  return true;
 })().catch(()=>{firebaseStoragePromise=null;return false});
 return firebaseStoragePromise;
}
const WS_TOKEN_STORAGE_KEY="sera-ws-session-token";
try{
 sessionStorage.removeItem(WS_TOKEN_STORAGE_KEY);
 localStorage.removeItem(WS_TOKEN_STORAGE_KEY);
}catch{}
let authMode="none",workspaceSessionToken="",workspaceAccessExpiresAt=0,workspaceUser=null,staticHostMode=false,activeWsRefreshPromise=null;
function setWorkspaceSessionToken(token,accessExpiresAt=0){
 const clean=typeof token==="string"&&/^[a-f0-9]{64}$/i.test(token)?token:"";
 workspaceSessionToken=clean;
 workspaceAccessExpiresAt=clean?(Number(accessExpiresAt)||Date.now()+14*60*1000):0;
 try{
  sessionStorage.removeItem(WS_TOKEN_STORAGE_KEY);
  localStorage.removeItem(WS_TOKEN_STORAGE_KEY);
 }catch{}
}
async function refreshWorkspaceAccessToken(){
 if(staticHostMode)return false;
 if(activeWsRefreshPromise)return activeWsRefreshPromise;
 activeWsRefreshPromise=(async()=>{
  try{
   const res=await fetchWithTimeout("/api/auth/refresh",{
    method:"POST",
    headers:{"x-requested-with":"fetch"},
    credentials:"same-origin",
    cache:"no-store"
   },6000);
   const ct=res.headers.get("content-type")||"";
   const data=ct.includes("application/json")?await res.json().catch(()=>null):null;
   if(res.ok&&data&&data.ok&&data.token&&data.user){
    setWorkspaceSessionToken(data.token,data.accessExpiresAt);
    workspaceUser=data.user;
    return true;
   }
   if(res.status===401||data?.sessionRevoked){
    setWorkspaceSessionToken("",0);
    if(currentUser&&currentUser.workspaceAuth&&!currentUser.staticLocal){
     workspaceUser=null;
     handleAuthState(null);
    }
   }
   return false;
  }catch{
   return false;
  }finally{
   activeWsRefreshPromise=null;
  }
 })();
 return activeWsRefreshPromise;
}
const wsSnapshotSubs=new Map();
function staticReadDb(){
 try{return JSON.parse(localStorage.getItem("sera-static-ws-db")||"{}")}catch{return{}}
}
function staticWriteDb(dbObj){
 try{localStorage.setItem("sera-static-ws-db",JSON.stringify(dbObj))}catch{}
}
function workspaceHeaders(extra={}){
 const h={"x-requested-with":"fetch",...extra};
 if(workspaceSessionToken)h.authorization="Bearer "+workspaceSessionToken;
 return h;
}
async function wsAuthorizedFetch(url,opts={}){
 const buildInit=()=>{
  const extraHeaders=opts.headers||{};
  return{...opts,credentials:"same-origin",headers:workspaceHeaders(extraHeaders)};
 };
 if(isWorkspaceMode()&&workspaceSessionToken&&workspaceAccessExpiresAt>0&&workspaceAccessExpiresAt-Date.now()<60000){
  await refreshWorkspaceAccessToken();
 }
 let res=await fetch(url,buildInit());
 if(res.status===401&&!staticHostMode&&isWorkspaceMode()){
  const refreshed=await refreshWorkspaceAccessToken();
  if(refreshed){
   res=await fetch(url,buildInit());
  }
 }
 return res;
}
function isWorkspaceMode(){return authMode==="workspace"||(workspaceUser&&!currentUser?.getIdToken)}
async function fetchWorkspaceDocs(coll,params=""){
 if(staticHostMode){
  const dbObj=staticReadDb();
  const list=Array.isArray(dbObj[coll])?dbObj[coll]:[];
  const uid=currentUser?.uid||workspaceUser?.uid||"";
  if(params.includes("mine=1")){
   return list.filter(d=>coll==="onlineProducts"?d.ownerUid===uid:d.uid===uid);
  }
  if(params.includes("district=")){
   const q=new URLSearchParams(params.replace(/^\?/,"")).get("district")||"";
   if(q==="all")return list;
   return list.filter(d=>String(d.district||"")===q||String(d.district||"")==="all");
  }
  return list;
 }
 const res=await wsAuthorizedFetch(`/api/workspace/docs/${encodeURIComponent(coll)}${params}`);
 const data=await res.json().catch(()=>({}));
 if(res.status===402&&data.subscriptionRequired&&data.subscription){applySubscriptionState(data.subscription,true)}
 if(!res.ok)throw new Error(data.error||"Workspace request failed");
 return Array.isArray(data.docs)?data.docs:[];
}
async function notifyWsCollection(coll){
 const subs=wsSnapshotSubs.get(coll);
 if(!subs||!subs.size)return;
 try{
  const docs=await fetchWorkspaceDocs(coll,"?mine=1");
  const snap={empty:docs.length===0,docs:docs.map(d=>({id:d.id,ref:{__wsRef:true,coll,id:d.id},data:()=>d}))};
  subs.forEach(cb=>{try{cb(snap)}catch{}});
 }catch(err){
  subs.forEach(cb=>{});
 }
}
function collection(targetDb,name){
 if(!isWorkspaceMode()&&targetDb)return fbCollection(targetDb,name);
 return{__wsColl:true,name};
}
function doc(targetDb,coll,id){
 if(!isWorkspaceMode()&&targetDb)return fbDoc(targetDb,coll,id);
 return{__wsRef:true,coll,id};
}
function where(field,op,value){return{__wsWhere:true,field,op,value}}
function query(target,...clauses){
 if(!isWorkspaceMode()&&!target?.__wsColl)return fbQuery(target,...clauses);
 return{__wsQuery:true,coll:target.name,clauses:clauses.filter(c=>c&&c.__wsWhere)};
}
async function getDocs(target){
 if(!isWorkspaceMode()&&!target?.__wsColl&&!target?.__wsQuery){
  try{return await fbGetDocs(target)}
  catch(err){handleFirestoreError(err,OperationType.LIST,target?._query?.path?.segments?.join("/")||"firestore");throw err}
 }
 const coll=target.coll||target.name;
 const clauses=target.clauses||[];
 const distClause=clauses.find(c=>c.field==="district"&&c.op==="==");
 const mineClause=clauses.find(c=>c.field==="uid"||c.field==="ownerUid");
 let qs="";
 if(coll==="onlineProducts"&&distClause&&!mineClause){
  qs="?district="+encodeURIComponent(String(distClause.value||""));
 }else if(mineClause){
  qs="?mine=1";
 }
 const docs=await fetchWorkspaceDocs(coll,qs);
 return{empty:docs.length===0,docs:docs.map(d=>({id:d.id,ref:{__wsRef:true,coll,id:d.id},data:()=>d}))};
}
async function addDoc(target,data){
 if(!isWorkspaceMode()&&!target?.__wsColl){
  try{return await fbAddDoc(target,data)}
  catch(err){handleFirestoreError(err,OperationType.CREATE,target?.path||"firestore");throw err}
 }
 const coll=target.name;
 if(staticHostMode){
  const dbObj=staticReadDb();
  const id="loc_"+Date.now()+"_"+Math.random().toString(36).slice(2,8);
  const entry={...data,id};
  if(!Array.isArray(dbObj[coll]))dbObj[coll]=[];
  dbObj[coll].unshift(entry);
  staticWriteDb(dbObj);
  await notifyWsCollection(coll);
  return{id,ref:{__wsRef:true,coll,id}};
 }
 const res=await wsAuthorizedFetch(`/api/workspace/docs/${encodeURIComponent(coll)}`,{
  method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)
 });
 const out=await res.json().catch(()=>({}));
 if(res.status===402&&out.subscriptionRequired&&out.subscription){applySubscriptionState(out.subscription,true)}
 if(!res.ok)throw new Error(out.error||"Save failed");
 await notifyWsCollection(coll);
 return{id:out.id,ref:{__wsRef:true,coll,id:out.id}};
}
async function setDoc(docRef,data,options){
 if(!isWorkspaceMode()&&!docRef?.__wsRef){
  try{return await fbSetDoc(docRef,data,options)}
  catch(err){handleFirestoreError(err,OperationType.UPDATE,docRef?.path||"firestore");throw err}
 }
 if(staticHostMode){
  const dbObj=staticReadDb();
  if(!Array.isArray(dbObj[docRef.coll]))dbObj[docRef.coll]=[];
  const idx=dbObj[docRef.coll].findIndex(d=>d.id===docRef.id);
  const item=options?.merge&&idx>=0?{...dbObj[docRef.coll][idx],...data,id:docRef.id}:{...data,id:docRef.id};
  if(idx>=0)dbObj[docRef.coll][idx]=item;else dbObj[docRef.coll].unshift(item);
  staticWriteDb(dbObj);
  await notifyWsCollection(docRef.coll);
  return{ok:true};
 }
 // Workspace POST upserts by id for the owner (server rejects ids owned by others)
 const res=await wsAuthorizedFetch(`/api/workspace/docs/${encodeURIComponent(docRef.coll)}`,{
  method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...data,id:docRef.id})
 });
 const out=await res.json().catch(()=>({}));
 if(res.status===402&&out.subscriptionRequired&&out.subscription){applySubscriptionState(out.subscription,true)}
 if(!res.ok)throw new Error(out.error||"Save failed");
 await notifyWsCollection(docRef.coll);
 return out;
}
async function updateDoc(docRef,data){
 if(!isWorkspaceMode()&&!docRef?.__wsRef){
  try{return await fbUpdateDoc(docRef,data)}
  catch(err){handleFirestoreError(err,OperationType.UPDATE,docRef?.path||"firestore");throw err}
 }
 if(staticHostMode){
  const dbObj=staticReadDb();
  const arr=Array.isArray(dbObj[docRef.coll])?dbObj[docRef.coll]:[];
  const idx=arr.findIndex(d=>d.id===docRef.id);
  if(idx>=0){arr[idx]={...arr[idx],...data};staticWriteDb(dbObj);}
  await notifyWsCollection(docRef.coll);
  return{ok:true};
 }
 const res=await wsAuthorizedFetch(`/api/workspace/docs/${encodeURIComponent(docRef.coll)}/${encodeURIComponent(docRef.id)}`,{
  method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify(data)
 });
 const out=await res.json().catch(()=>({}));
 if(res.status===402&&out.subscriptionRequired&&out.subscription){applySubscriptionState(out.subscription,true)}
 if(!res.ok)throw new Error(out.error||"Update failed");
 await notifyWsCollection(docRef.coll);
 return out;
}
async function deleteDoc(docRef){
 if(!isWorkspaceMode()&&!docRef?.__wsRef){
  try{return await fbDeleteDoc(docRef)}
  catch(err){handleFirestoreError(err,OperationType.DELETE,docRef?.path||"firestore");throw err}
 }
 if(staticHostMode){
  const dbObj=staticReadDb();
  const arr=Array.isArray(dbObj[docRef.coll])?dbObj[docRef.coll]:[];
  dbObj[docRef.coll]=arr.filter(d=>d.id!==docRef.id);
  staticWriteDb(dbObj);
  await notifyWsCollection(docRef.coll);
  return{ok:true};
 }
 const res=await wsAuthorizedFetch(`/api/workspace/docs/${encodeURIComponent(docRef.coll)}/${encodeURIComponent(docRef.id)}`,{
  method:"DELETE"
 });
 const out=await res.json().catch(()=>({}));
 if(res.status===402&&out.subscriptionRequired&&out.subscription){applySubscriptionState(out.subscription,true)}
 if(!res.ok)throw new Error(out.error||"Delete failed");
 await notifyWsCollection(docRef.coll);
 return out;
}
function onSnapshot(target,onNext,onError){
 const errHandler=err=>{
  if(typeof onError==="function")onError(err);
  else handleFirestoreError(err,OperationType.LIST,target?.coll||target?.name||"unknown");
 };
 if(!isWorkspaceMode()&&!target?.__wsColl&&!target?.__wsQuery&&fbOnSnapshot)return fbOnSnapshot(target,onNext,errHandler);
 const coll=target.coll||target.name;
 if(!wsSnapshotSubs.has(coll))wsSnapshotSubs.set(coll,new Set());
 const subs=wsSnapshotSubs.get(coll);
 subs.add(onNext);
 fetchWorkspaceDocs(coll,"?mine=1").then(docs=>{
  if(!subs.has(onNext))return;
  onNext({empty:docs.length===0,docs:docs.map(d=>({id:d.id,ref:{__wsRef:true,coll,id:d.id},data:()=>d}))});
 }).catch(err=>{if(onError)onError(err)});
 return()=>{subs.delete(onNext)};
}
function writeBatch(targetDb){
 if(!isWorkspaceMode()&&targetDb)return fbWriteBatch(targetDb);
 const ops=[];
 return{
  set(docRef,data){ops.push({op:"set",coll:docRef.coll,id:docRef.id,data})},
  delete(docRef){ops.push({op:"delete",coll:docRef.coll,id:docRef.id})},
  async commit(){
   if(!ops.length)return;
   if(staticHostMode){
    const dbObj=staticReadDb();
    const touched=new Set();
    ops.forEach(op=>{
     if(!Array.isArray(dbObj[op.coll]))dbObj[op.coll]=[];
     if(op.op==="delete"){dbObj[op.coll]=dbObj[op.coll].filter(d=>d.id!==op.id)}
     else if(op.op==="set"){
      const idx=dbObj[op.coll].findIndex(d=>d.id===op.id);
      const item={...(op.data||{}),id:op.id};
      if(idx>=0)dbObj[op.coll][idx]=item;else dbObj[op.coll].unshift(item);
     }
     touched.add(op.coll);
    });
    staticWriteDb(dbObj);
    for(const coll of touched)await notifyWsCollection(coll);
    return;
   }
   const res=await wsAuthorizedFetch("/api/workspace/batch",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({ops})
   });
   const out=await res.json().catch(()=>({}));
   if(res.status===402&&out.subscriptionRequired&&out.subscription){applySubscriptionState(out.subscription,true)}
   if(!res.ok)throw new Error(out.error||"Batch failed");
   for(const coll of out.collections||[])await notifyWsCollection(coll);
  }
 };
}
let currentUser=null, productsData=[], salesData=[], moduleData={}, unsubscribeProducts=null, unsubscribeSales=null, unsubscribeDue=null, unsubscribeBkash=null, unsubscribeNagad=null, unsubscribeSchoolQuestions=null, unsubscribeSchoolDocuments=null, unsubscribeComputer=null, unsubscribeSchoolStudents=null, unsubscribePrintOrders=null, activeGlobalSearchQuery="";
let settingsStatusKey="settingsSavedForUser", deleteAllStatusKey="";
let onlineEnabled=false,onlineDistrict="",onlineSettingsReady=Promise.resolve();
let onlineCatalogRequest=0;
let cloudParentId="",cloudTrail=[],cloudCache={files:[],folders:[]},cloudTrashMode=false,cloudPreviewObjectUrl=null;
let jarvisHistory=[],jarvisMemory=[],jarvisRoutines=[],jarvisBgTasks=[],jarvisStageData=null,jarvisRoutineTicker=null,jarvisAttachment=null,jarvisSearchEnabled=true,jarvisVoiceEnabled=(()=>{try{return localStorage.getItem("sera-jarvis-voice")!=="0"}catch{return true}})(),jarvisSelectedBrain=(()=>{try{const v=localStorage.getItem("sera-jarvis-brain");return ["auto","gemini","openrouter"].includes(v)?v:"auto"}catch{return "auto"}})(),jarvisRecognition=null,jarvisInitialized=false,jarvisSending=false;
let shopPaymentSettings={bkash:"",bkashType:"Personal",bkashVerified:false,bkashVerifiedAt:"",nagad:"",nagadType:"Personal",nagadVerified:false,nagadVerifiedAt:""},activeSellProduct=null,selectedSellMethod="cash";
let walletAccountingSettings={bkashOpening:0,bkashCommRate:4.1,nagadOpening:0,nagadCommRate:4.1};
const walletVerifyState={bkash:{verificationId:"",pendingPhone:"",recaptcha:null},nagad:{verificationId:"",pendingPhone:"",recaptcha:null},webhookUrls:{bkash:"",nagad:""},syncBusy:false};
let adminSessionToken="",adminPanelStatus={authenticated:false,needsSetup:false,envPasscodeConfigured:false,firebaseConfigured:false,configuredAdminEmail:""},adminOverviewCache=null,siteConfigState={noticeEnabled:false,noticeText:"",noticeTone:"info",maintenanceEnabled:false,maintenanceMessage:"",enableCloudUploads:true,enableAiAgents:true,enableOnlineCatalog:true,supportPhone:"",supportEmail:""};
let subscriptionState={
 state:"free",active:true,locked:false,isAdmin:false,daysLeft:9999,hoursLeft:9999,
 trialEndsAt:0,paidUntil:0,activeUntil:0,
 plan:{enabled:true,trialDays:7,monthlyPrice:200,yearlyPrice:2000,yearlyMonths:12,weeklyPrice:200,periodDays:30,bkashNumber:"01626375270",bkashType:"Personal",method:"bkash"},
 payments:[]
};
let selectedSubMethod="bkash";
let dashChartRange="7d";
let adChartRange="7d",adSearchQuery="",lastAdminAliasReport=null,lastAdminSecurityOverview=null;
let helpSearchQuery="";
const HELP_GUIDE_CATALOG=[
 {page:"dashboard",icon:"fa-house",bnTitle:"ড্যাশবোর্ড ও সারসংক্ষেপ",enTitle:"Dashboard & Overview",bnStep:"ধাপ ১ · প্রতিদিনের হিসাব",enStep:"Step 1 · Daily Summary",bnDesc:"আজকের মোট বিক্রি, মোট লাভ, খরচ, স্টক অবস্থা ও ৭/৩০/৯০ দিনের চার্ট এক নজরে দেখুন।",enDesc:"Track total sales, profit, expenses, stock health, and 7/30/90-day charts in one clear view."},
 {page:"products",icon:"fa-list-check",bnTitle:"পণ্য তালিকা ও দ্রুত বিক্রি",enTitle:"Products & Quick Sale",bnStep:"ধাপ ২ · ইনভেন্টরি",enStep:"Step 2 · Inventory",bnDesc:"নতুন পণ্য যোগ করুন, স্টক বাড়ান, ছবি সেট করুন এবং নগদ, বিকাশ, নগদ ওয়ালেট বা বাকিতে বিক্রি করুন।",enDesc:"Add items, update stock, attach product images, and record cash, bKash, Nagad, or due sales."},
 {page:"electronics",icon:"fa-tv",bnTitle:"ইলেকট্রনিক্স পণ্য",enTitle:"Electronics Store",bnStep:"ধাপ ৩ · ক্যাটাগরি",enStep:"Step 3 · Category",bnDesc:"ইলেকট্রনিক্স আইটেম আলাদাভাবে সাজিয়ে ক্রয়মূল্য, বিক্রয়মূল্য ও স্টক দ্রুত হিসাব করুন।",enDesc:"Manage electronics inventory separately with dedicated buy/sell pricing and stock alerts."},
 {page:"computer",icon:"fa-laptop",bnTitle:"কম্পিউটার সার্ভিস",enTitle:"Computer Service",bnStep:"সার্ভিস বিলিং",enStep:"Service Billing",bnDesc:"উইন্ডোজ সেটআপ, সফটওয়্যার, মেরামত ও হার্ডওয়্যার আপগ্রেডের কাজের তালিকা এবং বিল সংরক্ষণ করুন।",enDesc:"Record Windows installs, software setup, repairs, and hardware upgrade jobs with prices."},
 {page:"school",icon:"fa-graduation-cap",bnTitle:"স্কুল ও কলেজ সেবা",enTitle:"School & College Desk",bnStep:"ফর্ম ও নোট",enStep:"Forms & Notes",bnDesc:"ভর্তি ফর্ম, প্রশ্নপত্র ও শিক্ষার্থীর ফি সংক্রান্ত কাজ সহজে সংরক্ষণ এবং খোঁজাখুঁজি করুন।",enDesc:"Save student fee entries, school forms, and question documents neatly in one workspace."},
 {page:"print",icon:"fa-print",bnTitle:"কার্ড ও ফটো প্রিন্ট",enTitle:"Card & Photo Printing",bnStep:"প্রিন্ট অর্ডার",enStep:"Print Orders",bnDesc:"পাসপোর্ট ছবি, ৩R ছবি, আইডি ফটোকপি ও কালার প্রিন্টের অর্ডার ও মোট দাম হিসাব করুন।",enDesc:"Track passport photos, 3R prints, ID photocopies, color prints, and order totals."},
 {page:"bkash",icon:"fa-paper-plane",bnTitle:"বিকাশ এজেন্ট হিসাব",enTitle:"bKash Agent Ledger",bnStep:"মোবাইল ব্যাংকিং",enStep:"Mobile Banking",bnDesc:"ক্যাশ-ইন, ক্যাশ-আউট, কমিশন রেট এবং ওপেনিং ব্যালেন্স স্বয়ংক্রিয়ভাবে হিসাব রাখুন।",enDesc:"Manage cash-in, cash-out, opening float, and commission rate calculations accurately."},
 {page:"nagad",icon:"fa-mobile-screen",bnTitle:"নগদ এজেন্ট হিসাব",enTitle:"Nagad Agent Ledger",bnStep:"মোবাইল ব্যাংকিং",enStep:"Mobile Banking",bnDesc:"নগদ এজেন্ট লেনদেন, মোট কমিশন এবং কাস্টমারের নম্বর নিরাপদভাবে আলাদা সংরক্ষণ করুন।",enDesc:"Track Nagad agent transactions, commissions, and customer records cleanly."},
 {page:"due",icon:"fa-book",bnTitle:"বাকি খাতা ও পরিশোধ",enTitle:"Due Ledger",bnStep:"বাকি হিসাব",enStep:"Due Tracking",bnDesc:"পণ্য বা নগদ বাকি দিন, কাস্টমারের নাম/ফোন রাখুন এবং টাকা জমা হলে এক ক্লিকে পরিশোধ করুন।",enDesc:"Save product or cash dues with customer contact details and settle payments in one click."},
 {page:"online-products",icon:"fa-store",bnTitle:"অনলাইন পণ্য ক্যাটালগ",enTitle:"Online Products",bnStep:"ডিজিটাল শপ",enStep:"Digital Catalog",bnDesc:"জেলা অনুযায়ী পণ্য প্রকাশ করুন এবং অন্যান্য দোকানের অনলাইন পণ্য ও দাম দেখুন।",enDesc:"Publish products by district and browse active online listings effortlessly."},
 {page:"barcode",icon:"fa-barcode",bnTitle:"বারকোড দাম ও স্ক্যানার",enTitle:"Barcode Scanner & Price",bnStep:"ক্যামেরা স্ক্যান",enStep:"Camera Scan",bnDesc:"ফোন বা ওয়েবক্যামেরা দিয়ে বারকোড স্ক্যান করে তাৎক্ষণিক পণ্যের দাম ও বিস্তারিত দেখুন।",enDesc:"Scan barcodes via camera or manual code entry to check prices and inventory instantly."},
 {page:"product-photos",icon:"fa-images",bnTitle:"পণ্যের ছবি গ্যালারি",enTitle:"Product Photos",bnStep:"ভিজ্যুয়াল",enStep:"Gallery",bnDesc:"সকল পণ্যের ছবি একসাথে বড় করে দেখুন ও দ্রুত পণ্য চিনে নিতে ব্যবহার করুন।",enDesc:"Browse every product thumbnail in a clean zoomable gallery."},
 {page:"cloud",icon:"fa-cloud",bnTitle:"ক্লাউড স্টোরেজ",enTitle:"Cloud Storage",bnStep:"নিরাপদ ফাইল",enStep:"File Vault",bnDesc:"দোকানের গুরুত্বপূর্ণ ফাইল, রসিদ, Word ফাইল এবং ছবি ক্লাউডে ফোল্ডার করে নিরাপদে রাখুন।",enDesc:"Upload, preview, organize folders, and protect shop documents and images safely."},
 {page:"ai-agent",icon:"fa-atom",bnTitle:"Mark LVIII (JARVIS AI)",enTitle:"Mark LVIII (JARVIS AI)",bnStep:"স্মার্ট সহকারী",enStep:"Smart Assistant",bnDesc:"দোকানের বিক্রি, লাভ, বাকি বা অ্যাপ ব্যবহারের যেকোনো প্রশ্ন বাংলায় বা ইংরেজিতে জিজ্ঞাসা করুন।",enDesc:"Ask Jarvis in Bangla or English about your sales, dues, profits, or troubleshooting."},
 {page:"settings",icon:"fa-gear",bnTitle:"সেটিং ও নিরাপত্তা",enTitle:"Settings & Security",bnStep:"কাস্টমাইজ",enStep:"Customize",bnDesc:"ভাষা, থিম, দোকানের নাম/ঠিকানা, বিকাশ-নগদ নম্বর ও ২-ধাপের নিরাপত্তা সেট করুন।",enDesc:"Change language, theme, business profile, wallet numbers, and 2FA protection."},
 {page:"subscription",icon:"fa-crown",bnTitle:"সাবস্ক্রিপশন (৭ দিন ফ্রি, তারপর ৳২০০/মাস বা ৳২,০০০/বছর)",enTitle:"Subscription (7-day trial, then ৳200/month or ৳2,000/year)",bnStep:"সাবস্ক্রিপশন",enStep:"Subscription",bnDesc:"৭ দিন ফ্রি ট্রায়াল, তারপর বিকাশে মাসে ৳২০০। Send Money করে নম্বর ও TrxID জমা দিন, অ্যাডমিন অনুমোদন দিলে ৩০ দিন প্রিমিয়াম চালু হবে।",enDesc:"7-day free trial, then ৳200/month via bKash. Send Money, submit sender number + TrxID, admin approval activates 30 days."}
];
let accountMfaEnabled=false;
const $=id=>document.getElementById(id);
/* Performance: heavy feature scripts are not needed to paint login,
   customer or dashboard. Load them on first use, or during idle time
   inside the signed-in workspace, instead of blocking every entry. */
const LAZY_FEATURE_SCRIPTS={due:"due-ledger-engine.js?v=108",payment:"payment-gateway-ui.js?v=110",jarvis:"jarvis-assistant.js?v=108"};
const lazyFeaturePromises={};
function ensureFeatureScript(name){
 if(name==="due"&&window.SeraDueLedger)return Promise.resolve(true);
 if(name==="payment"&&window.SeraPaymentGateway)return Promise.resolve(true);
 if(name==="jarvis"&&window.SeraJarvisHud)return Promise.resolve(true);
 if(lazyFeaturePromises[name])return lazyFeaturePromises[name];
 const src=LAZY_FEATURE_SCRIPTS[name]; if(!src)return Promise.resolve(false);
 lazyFeaturePromises[name]=loadScriptOnce(src).then(()=>{
  if(name==="due"&&typeof renderDue==="function"&&Array.isArray(moduleData?.due)){
   renderDue(moduleData.due);
   const total=getDueLedgerTotalOutstanding();
   if($("total-due-val"))$("total-due-val").textContent="৳"+total;
   if($("mob-total-due-val"))$("mob-total-due-val").textContent="৳"+total;
  }
  if(name==="payment"&&window.SeraPaymentHost)window.SeraPaymentGateway?.init?.(window.SeraPaymentHost);
  if(name==="jarvis"&&window.SeraJarvisBridge)window.SeraJarvisHud?.init?.(window.SeraJarvisBridge);
  return true;
 }).catch(()=>{delete lazyFeaturePromises[name];return false});
 return lazyFeaturePromises[name];
}
function scheduleIdleFeatureScripts(){
 const path=location.pathname.toLowerCase();
 if(path.startsWith("/customer")||path.startsWith("/login")||path.startsWith("/shop-select"))return;
 const run=()=>{ensureFeatureScript("due");ensureFeatureScript("payment");setTimeout(()=>ensureFeatureScript("jarvis"),2500);};
 if("requestIdleCallback" in window)requestIdleCallback(run,{timeout:4000});
 else setTimeout(run,1800);
}

const translations={
 bn:{
  appTitle:"সেরা বিজনেস হাব",login:"লগইন / অ্যাকাউন্ট",logout:"লগআউট",dashboard:"ড্যাশবোর্ড",products:"পণ্য তালিকা",electronics:"ইলেকট্রনিক্স পণ্য",computer:"কম্পিউটার সার্ভিস",studioHubMenu:"স্টুডিও",school:"স্কুল কলেজ",print:"কার্ড/ফটো প্রিন্ট",bkash:"বিকাশ এজেন্ট",nagad:"নগদ এজেন্ট",due:"বাকি খাতা",settings:"সেটিং",search:"অনুসন্ধান করুন",monthlyReport:"মাসিকের রিপোর্ট (PDF)",monthlySales:"মাসিক মোট বিক্রি",monthlyProfit:"মাসিক মোট লাভ",totalDue:"মোট বাকি",addNewItem:"নতুন আইটেম যোগ করুন",newProduct:"নতুন পণ্য",recentProducts:"সাম্প্রতিক পণ্য তালিকা",image:"ছবি",productName:"পণ্যের নাম",category:"ক্যাটাগরি",stock:"স্টক",buyPrice:"ক্রয়মূল্য",sellPrice:"বিক্রয়মূল্য",action:"অ্যাকশন",loginToView:"তথ্য দেখতে অনুগ্রহ করে লগইন করুন।",dataLoading:"তথ্য লোড হচ্ছে...",dataLoadRetry:"তথ্য লোডে সমস্যা হয়েছে, আবার চেষ্টা করা হচ্ছে...",grandTotal:"সর্বমোট",addProduct:"পণ্য যোগ করুন",addService:"+ সার্ভিস যোগ করুন",customerService:"কাস্টমার/সার্ভিস",mobile:"মোবাইল নম্বর",serviceDetails:"সার্ভিসের বিবরণ",price:"মূল্য",save:"সেভ",addInfo:"+ তথ্য যোগ করুন",studentName:"শিক্ষার্থীর নাম",class:"শ্রেণি/ক্লাস",fee:"ফি",addOrder:"+ অর্ডার যোগ করুন",customerName:"কাস্টমারের নাম",orderType:"অর্ডারের ধরন (কার্ড/ফটো/প্রিন্ট)",quantity:"পরিমাণ",saveCustomerTransaction:"কাস্টমারের নম্বর / লেনদেন সংরক্ষণ",dueShort:"বাকি",paid:"পরিশোধ",dueAmount:"বাকি টাকা",note:"নোট",languageSettings:"ভাষা",selectLanguage:"ভাষা নির্বাচন করুন",businessInfo:"ব্যবসার তথ্য",businessName:"ব্যবসার নাম",businessMobile:"ব্যবসার মোবাইল নম্বর",address:"ঠিকানা",saveSettings:"সেটিং সেভ করুন",phoneNumbers:"ফোন নম্বর",deleteAllTitle:"সব হিসাব ও ডাটা মুছুন",deleteAll:"সব ডাটা মুছুন",addNewProduct:"নতুন পণ্য যোগ করুন",productImage:"পণ্যের ছবি:",categoryExample:"ক্যাটাগরি (যেমন: ইলেকট্রনিক্স)",stockQuantity:"স্টক পরিমাণ",buyPriceCurrency:"ক্রয়মূল্য (৳)",sellPriceCurrency:"বিক্রয়মূল্য (৳)",add:"যোগ করুন",cancel:"বাতিল",sell:"বিক্রি",delete:"ডিলিট",addStock:"স্টক যোগ",noProducts:"কোনো পণ্য নেই।",noData:"কোনো তথ্য পাওয়া যায়নি।",noRecords:"কোনো তথ্য নেই।",noTransactions:"কোনো লেনদেন নেই।",name:"নাম",phone:"নম্বর",type:"ধরন",amount:"টাকা",status:"স্ট্যাটাস",date:"তারিখ",details:"বিবরণ",className:"শ্রেণি",orderQuantity:"পরিমাণ",deletePrompt:"ডাটা ডিলিট করবেন?",deleteProductPrompt:"পণ্যটি ডিলিট করতে চান?",stockPrompt:"কতটি স্টক যোগ করবেন?",stockEnded:"স্টক শেষ!",invalidStock:"সঠিক স্টক পরিমাণ লিখুন।",loginRequired:"এই অংশ ব্যবহার করতে আগে লগইন করুন!",loginFailed:"লগইন করা যায়নি: ",saveFailed:"ডাটা সেভ করতে সমস্যা হয়েছে: ",actionFailed:"কাজটি সম্পন্ন হয়নি: ",deleted:"পরিশোধিত",dueStatus:"বাকি",saveError:"সেভ করা যায়নি: ",bkashInfo:"এখানে নম্বর আলাদা করে সংরক্ষণ হবে। এই ফর্ম নিজে থেকে bKash-এর আসল অ্যাকাউন্টের লেনদেন পড়বে না; SMS / Webhook অটো-সিঙ্ক ব্যবহার করুন।",nagadInfo:"নম্বর ও লেনদেন আলাদাভাবে Firebase-এ সংরক্ষণ হবে। আসল Nagad account-এর transaction automatically পড়ার জন্য Nagad API/merchant access প্রয়োজন।",settingsPhoneHint:"bKash/Nagad নম্বর আপনার নিজের অ্যাকাউন্টের ডাটায় রাখা হবে।",deleteAllHint:"এই অ্যাকাউন্টের পণ্য, বিক্রি, লাভ, বাকি এবং অন্যান্য সংরক্ষিত হিসাব স্থায়ীভাবে মুছে যাবে। Gmail লগইন অ্যাকাউন্ট মুছবে না。",bkashNumber:"বিকাশ নম্বর",nagadNumber:"নগদ নম্বর",saveTransaction:"লেনদেন সেভ",bkashSummary:"বিকাশ হিসাব",nagadSummary:"নগদ হিসাব"
 },
 en:{
  appTitle:"Sera Business Hub",login:"Sign In / Account",logout:"Log out",dashboard:"Dashboard",products:"Product List",electronics:"Electronics Products",computer:"Computer Service",studioHubMenu:"Studio",school:"School & College",print:"Card/Photo Printing",bkash:"bKash Agent",nagad:"Nagad Agent",due:"Due Ledger",settings:"Settings",search:"Search",monthlyReport:"Monthly Report (PDF)",monthlySales:"Total Monthly Sales",monthlyProfit:"Total Monthly Profit",totalDue:"Total Due",addNewItem:"Add New Item",newProduct:"New Product",recentProducts:"Recent Products",image:"Image",productName:"Product Name",category:"Category",stock:"Stock",buyPrice:"Buy Price",sellPrice:"Sell Price",action:"Action",loginToView:"Please log in to view data.",dataLoading:"Loading data...",dataLoadRetry:"Data could not load; retrying...",grandTotal:"Grand Total",addProduct:"Add Product",addService:"+ Add Service",customerService:"Customer/Service",mobile:"Mobile Number",serviceDetails:"Service Details",price:"Price",save:"Save",addInfo:"+ Add Information",studentName:"Student Name",class:"Class/Grade",fee:"Fee",addOrder:"+ Add Order",customerName:"Customer Name",orderType:"Order Type (Card/Photo/Print)",quantity:"Quantity",saveCustomerTransaction:"Save Customer Number / Transaction",dueShort:"Due",paid:"Paid",dueAmount:"Due Amount",note:"Note",languageSettings:"Language",selectLanguage:"Select language",businessInfo:"Business Information",businessName:"Business Name",businessMobile:"Business Phone Number",address:"Address",saveSettings:"Save Settings",phoneNumbers:"Phone Numbers",deleteAllTitle:"Delete All Records & Data",deleteAll:"Delete All Data",addNewProduct:"Add New Product",productImage:"Product Image:",categoryExample:"Category (e.g. Electronics)",stockQuantity:"Stock Quantity",buyPriceCurrency:"Buy Price (৳)",sellPriceCurrency:"Sell Price (৳)",add:"Add",cancel:"Cancel",sell:"Sell",delete:"Delete",addStock:"Add Stock",noProducts:"No products found.",noData:"No information found.",noRecords:"No records found.",noTransactions:"No transactions found.",name:"Name",phone:"Phone",type:"Type",amount:"Amount",status:"Status",date:"Date",details:"Details",className:"Class",orderQuantity:"Quantity",deletePrompt:"Delete this record?",deleteProductPrompt:"Delete this product?",stockPrompt:"How many units would you like to add?",stockEnded:"Out of stock!",invalidStock:"Enter a valid stock quantity.",loginRequired:"Please sign in first to use this feature.",loginFailed:"Could not sign in: ",saveFailed:"Could not save data: ",actionFailed:"Action failed: ",deleted:"Paid",dueStatus:"Due",saveError:"Could not save: ",bkashInfo:"This form stores the number separately. It does not read transactions from the actual bKash account; use SMS / Webhook auto-sync.",nagadInfo:"Numbers and transactions are stored separately in Firebase. Reading transactions from the actual Nagad account requires Nagad API/merchant access.",settingsPhoneHint:"bKash/Nagad numbers are stored in your account data.",deleteAllHint:"This permanently deletes this account's products, sales, profit, dues, and other saved records. It does not delete the Gmail login account.",bkashNumber:"bKash Number",nagadNumber:"Nagad Number",saveTransaction:"Save Transaction",bkashSummary:"bKash Records",nagadSummary:"Nagad Records"
 }
};
Object.assign(translations.bn,{
 deleteAllHint:"এই অ্যাকাউন্টের পণ্য, বিক্রি, লাভ, বাকি এবং অন্যান্য সংরক্ষিত হিসাব স্থায়ীভাবে মুছে যাবে। Gmail লগইন অ্যাকাউন্ট মুছবে না।",
 noDues:"কোনো বাকি নেই।",settingsSaved:"সেটিং সফলভাবে সেভ হয়েছে।",deleteAllConfirm:"এই অ্যাকাউন্টের সব পণ্য, বিক্রি, লাভ, বাকি, স্কুলের ফর্ম, Word ফাইল এবং অন্যান্য সংরক্ষিত হিসাব স্থায়ীভাবে মুছে ফেলবেন? এই কাজটি আর ফিরিয়ে নেওয়া যাবে না।",
 deletingData:"ডাটা মুছে ফেলা হচ্ছে...",dataDeleted:"এই অ্যাকাউন্টের সব হিসাব ও ডাটা মুছে ফেলা হয়েছে।",deleteFailed:"সব ডাটা মুছতে সমস্যা হয়েছে। আবার চেষ্টা করুন।",deleteError:"ডাটা মুছতে সমস্যা হয়েছে: ",settingsSavedForUser:"লগইন করা ইউজারের ডাটা আলাদা Firebase account-এ সংরক্ষিত হচ্ছে।",
 helpCenterMenu:"সাহায্য কেন্দ্র",helpCenterTitle:"সাহায্য কেন্দ্র",helpCenterSubtitle:"যেকোনো অপশন ও ফিচার সহজে বুঝতে গাইড দেখুন বা সরাসরি সাপোর্টে সাহায্য নিন",
 helpAskJarvisBtn:"Jarvis AI সহায়তা",helpCallTitle:"হেল্পলাইন সাপোর্ট",helpCallDesc:"জরুরি সমস্যা বা পেমেন্ট সহায়তার জন্য কল করুন",helpCallAction:"কল করুন",
 helpEmailTitle:"ইমেইল সাপোর্ট",helpEmailDesc:"সমস্যার বিবরণ ও স্ক্রিনশট পাঠান; পাসওয়ার্ড/কোড পাঠাবেন না",helpCopyAction:"কপি করুন",
 helpAiTitle:"তাৎক্ষণিক AI গাইড",helpAiDesc:"বাংলায় প্রশ্ন করুন; উত্তর যাচাই করে ব্যবহার করুন",helpOnline247:"AI গাইড",helpOpenAiAction:"চ্যাট শুরু",
 helpSecurityTitle:"নিরাপত্তা ও ব্যাকআপ",helpSecurityDesc:"পাসওয়ার্ড, ২-ধাপের কোড ও ডাটা সেটিং দেখুন",helpEncryptedText:"সুরক্ষিত",helpOpenSettingsAction:"সেটিং খুলুন",
 helpGuidesHeading:"সকল অপশনের সহজ গাইড",helpGuidesSub:"কোন অপশন দিয়ে কী কাজ হয় তা পরিষ্কারভাবে দেখুন ও এক ক্লিকে চালু করুন",helpSearchPh:"অপশন বা সমস্যার নাম লিখুন...",
 helpTicketFormTitle:"সাহায্যের নোট রাখুন",helpTicketFormSub:"এই ফর্মটি এই ডিভাইসেই নোট সংরক্ষণ করে—সাপোর্টে পাঠায় না। পাঠাতে ইমেইল করুন বা Jarvis-কে জিজ্ঞাসা করুন।",
 helpTopicLabel:"বিষয় নির্বাচন",helpTopicGeneral:"সাধারণ ব্যবহার ও গাইড",helpTopicSales:"পণ্য, বিক্রি ও বাকি খাতা",helpTopicWallet:"বিকাশ ও নগদ এজেন্ট হিসাব",helpTopicCloud:"ক্লাউড স্টোরেজ ও ব্যাকআপ",helpTopicBilling:"প্রিমিয়াম প্ল্যান ও পেমেন্ট",helpTopicTech:"প্রযুক্তিগত সমস্যা",
 helpSubjectLabel:"সমস্যার শিরোনাম",helpSubjectPh:"যেমন: বারকোড স্ক্যান বা পেমেন্ট...",helpMessageLabel:"বিস্তারিত লিখুন",helpMessagePh:"আপনার সমস্যা বা প্রশ্নটি বিস্তারিত লিখুন...",
 helpSaveRequestBtn:"অনুরোধ সংরক্ষণ করুন",helpAskAiNowBtn:"Jarvis AI-কে জিজ্ঞাসা করুন",helpHistoryTitle:"আমার সাহায্য তালিকা",
 helpEmailCopied:"সাপোর্ট ইমেইল কপি করা হয়েছে",helpTicketSaved:"আপনার সাহায্য অনুরোধ সংরক্ষণ করা হয়েছে",helpNoTickets:"এখনও কোনো সাহায্য অনুরোধ জমা নেই।",helpOpenModuleBtn:"খুলুন →",helpOpenPlanBtn:"প্ল্যান দেখুন →",helpNoMatch:"কোনো গাইড পাওয়া যায়নি।"
});
Object.assign(translations.en,{
 noDues:"No dues found.",settingsSaved:"Settings saved successfully.",deleteAllConfirm:"Permanently delete all products, sales, profit, dues, school forms, Word files, and other saved records for this account? This action cannot be undone.",
 deletingData:"Deleting data...",dataDeleted:"All records and data for this account have been deleted.",deleteFailed:"Could not delete all data. Please try again.",deleteError:"Could not delete data: ",settingsSavedForUser:"Data for the signed-in user is stored separately in Firebase.",
 helpCenterMenu:"Help Center",helpCenterTitle:"Help Center",helpCenterSubtitle:"Clear step-by-step guides for every feature and direct support options",
 helpAskJarvisBtn:"Jarvis AI Support",helpCallTitle:"Helpline Support",helpCallDesc:"Call for urgent help or subscription assistance",helpCallAction:"Call Now",
 helpEmailTitle:"Email Support",helpEmailDesc:"Send a description and screenshots; never send passwords or codes",helpCopyAction:"Copy Email",
 helpAiTitle:"Instant AI Guide",helpAiDesc:"Ask in Bengali or English; verify answers before acting",helpOnline247:"AI guide",helpOpenAiAction:"Start Chat",
 helpSecurityTitle:"Security & Backup",helpSecurityDesc:"Check password, 2FA, and backup settings",helpEncryptedText:"Protected",helpOpenSettingsAction:"Open Settings",
 helpGuidesHeading:"Clear Guide to Every Option",helpGuidesSub:"See what each menu option does and launch it in one click",helpSearchPh:"Search option or topic...",
 helpTicketFormTitle:"Send Help Request",helpTicketFormSub:"Save an issue note or ask Jarvis AI right away for instant steps.",
 helpTopicLabel:"Select Topic",helpTopicGeneral:"General Usage & Guide",helpTopicSales:"Products, Sales & Due Ledger",helpTopicWallet:"bKash & Nagad Agent Accounting",helpTopicCloud:"Cloud Storage & Backup",helpTopicBilling:"Premium Plan & Payments",helpTopicTech:"Technical Issue",
 helpSubjectLabel:"Issue Subject",helpSubjectPh:"e.g. Barcode scan or payment...",helpMessageLabel:"Details",helpMessagePh:"Describe your question or issue clearly...",
 helpSaveRequestBtn:"Save Request",helpAskAiNowBtn:"Ask Jarvis AI",helpHistoryTitle:"My Support Requests",
 helpEmailCopied:"Support email copied",helpTicketSaved:"Your help request has been saved",helpNoTickets:"No saved help requests yet.",helpOpenModuleBtn:"Open →",helpOpenPlanBtn:"View Plan →",helpNoMatch:"No matching guides found."
});
Object.assign(translations.bn,{
 selectComputerService:"সার্ভিস নির্বাচন করুন",windowsInstall:"উইন্ডোজ ইন্সটল",softwareInstall:"সফটওয়্যার ইন্সটল",computerRepair:"কম্পিউটার মেরামত",hardwareUpgrade:"হার্ডওয়্যার / RAM / SSD আপগ্রেড",virusRemoval:"ভাইরাস পরিষ্কার",printerSetup:"প্রিন্টার সেটআপ",networkSetup:"নেটওয়ার্ক / ইন্টারনেট সেটআপ",dataRecovery:"ডাটা রিকভারি",typingPrinting:"টাইপিং / প্রিন্টিং",onlineApplication:"অনলাইন আবেদন",otherComputerService:"অন্যান্য"
});
Object.assign(translations.en,{
 selectComputerService:"Select a service",windowsInstall:"Windows Installation",softwareInstall:"Software Installation",computerRepair:"Computer Repair",hardwareUpgrade:"Hardware / RAM / SSD Upgrade",virusRemoval:"Virus Removal",printerSetup:"Printer Setup",networkSetup:"Network / Internet Setup",dataRecovery:"Data Recovery",typingPrinting:"Typing / Printing",onlineApplication:"Online Application",otherComputerService:"Other"
});
Object.assign(translations.bn,{
 documentPrint:"ডকুমেন্ট প্রিন্ট",documentPhotocopy:"ডকুমেন্ট ফটোকপি",idCardPhotocopy:"আইডি কার্ড ফটোকপি",colorPrint:"কালার",blackWhitePrint:"সাদা-কালো",nonPrint:"নন",pageCount:"পৃষ্ঠা সংখ্যা",totalPrice:"মোট মূল্য",printType:"রঙের ধরন",color:"কালার",bw:"সাদা-কালো",non:"নন",photoAllSizes:"ছবি প্রিন্ট — সব সাইজ",passportPhoto:"পাসপোর্ট সাইজ ছবি",photo3R:"৩R সাইজ ছবি",allPrint:"সব ধরনের প্রিন্ট"
});
Object.assign(translations.en,{
 documentPrint:"Document Printing",documentPhotocopy:"Document Photocopy",idCardPhotocopy:"ID Card Photocopy",colorPrint:"Color",blackWhitePrint:"Black and white",nonPrint:"Non-color",pageCount:"Number of pages",totalPrice:"Total price",printType:"Color type",color:"Color",bw:"Black and white",non:"Non-color",photoAllSizes:"Photo Printing — All Sizes",passportPhoto:"Passport Size Photo",photo3R:"3R Size Photo",allPrint:"All Print Services"
});
Object.assign(translations.bn,{
 studentInfo:"শিক্ষার্থীর তথ্য",schoolName:"স্কুল / কলেজের নাম",customQuestions:"নিজের প্রশ্ন যোগ করুন",questionName:"প্রশ্নের নাম",addQuestion:"প্রশ্ন যোগ করুন",wordDocument:"Word ফাইল প্রিন্ট হিসাব",pageRate:"প্রতি পৃষ্ঠার দাম",uploadSave:"আপলোড ও সেভ",fileName:"ফাইলের নাম",pages:"পৃষ্ঠা",total:"মোট",download:"ফাইল দেখুন",noDocuments:"কোনো Word ফাইল সেভ করা হয়নি।",uploading:"ফাইল আপলোড হচ্ছে...",fileSaved:"Word ফাইল সেভ হয়েছে।",fileError:"ফাইল আপলোড করা যায়নি: ",invalidWordFile:"শুধু .doc বা .docx ফাইল আপলোড করুন।",questionSaved:"প্রশ্ন যোগ হয়েছে।",removeQuestion:"প্রশ্ন মুছুন",question:"প্রশ্ন"
});
Object.assign(translations.en,{
 studentInfo:"Student Information",schoolName:"School / College Name",customQuestions:"Add Your Own Questions",questionName:"Question name",addQuestion:"Add Question",wordDocument:"Word File Printing",pageRate:"Price per page",uploadSave:"Upload and Save",fileName:"File name",pages:"Pages",total:"Total",download:"Open file",noDocuments:"No Word files saved.",uploading:"Uploading file...",fileSaved:"Word file saved.",fileError:"Could not upload file: ",invalidWordFile:"Upload only .doc or .docx files.",questionSaved:"Question added.",removeQuestion:"Remove question",question:"Question"
});
Object.assign(translations.bn,{savingFileDetails:"ফাইল আপলোড হয়েছে, হিসাব সেভ হচ্ছে..."});
Object.assign(translations.en,{savingFileDetails:"File uploaded, saving the record..."});
Object.assign(translations.bn,{storageBucketMissing:"ক্লাউড স্টোরেজ এখন পাওয়া যাচ্ছে না। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।",uploadRetryExpired:"Storage আপলোডের retry limit শেষ হয়েছে। ইন্টারনেট ও Storage নিয়ম পরীক্ষা করে আবার চেষ্টা করুন।"});
Object.assign(translations.en,{storageBucketMissing:"Cloud storage is not available right now. Check your internet connection and try again.",uploadRetryExpired:"The Storage upload retry limit was reached. Check the internet connection and Storage rules, then try again."});
Object.assign(translations.bn,{
 appearanceSettings:"চেহারা",selectTheme:"থিম নির্বাচন করুন",glassMode:"ডার্ক ট্রান্সপারেন্ট গ্লাস (Dark Glass)",lightMode:"লাইট মোড",darkMode:"ডার্ক মোড",nightMode:"নাইট মোড"
});
Object.assign(translations.en,{
 appearanceSettings:"Appearance",selectTheme:"Choose theme",glassMode:"Dark Transparent Glass",lightMode:"Light mode",darkMode:"Dark mode",nightMode:"Night mode"
});
Object.assign(translations.bn,{
 businessManagement:"বিজনেস ম্যানেজমেন্ট",workspace:"ওয়ার্কস্পেস",secureWorkspace:"সুরক্ষিত ওয়ার্কস্পেস",today:"আজকের তারিখ",installApp:"অ্যাপ ইনস্টল",
 businessOverview:"বিজনেস ওভারভিউ",dashboardSubtitle:"আপনার ব্যবসার গুরুত্বপূর্ণ হিসাব, এক জায়গায়।",
 salesCaption:"বিক্রির সারসংক্ষেপ",profitCaption:"বিক্রি থেকে অর্জিত",dueCaption:"গ্রাহকের বকেয়া হিসাব",
 inventory:"ইনভেন্টরি",inventorySubtitle:"পণ্যের স্টক ও মূল্য এক নজরে দেখুন",
 inventoryHint:"আপনার পণ্যের স্টক ও মূল্য ব্যবস্থাপনা করুন",liveData:"লাইভ ডেটা"
});
Object.assign(translations.en,{
 businessManagement:"BUSINESS MANAGEMENT",workspace:"Workspace",secureWorkspace:"Secure workspace",today:"Today",installApp:"Install app",
 businessOverview:"BUSINESS OVERVIEW",dashboardSubtitle:"Your essential business numbers, all in one place.",
 salesCaption:"Sales summary",profitCaption:"Earned from sales",dueCaption:"Outstanding customer balance",
 inventory:"Inventory",inventorySubtitle:"Review your stock and pricing at a glance",
 inventoryHint:"Manage your product stock and pricing",liveData:"Live data"
});
Object.assign(translations.bn,{
 barcodeMenu:"বারকোড দাম",photoMenu:"পণ্যের ছবি",optionalBarcode:"বারকোড নম্বর (ঐচ্ছিক)",
 saveBarcode:"বারকোড সেট",barcodePrompt:"এই পণ্যের বারকোড নম্বর লিখুন:",
 barcodeRequired:"বারকোড নম্বর লিখুন।",barcodeDuplicate:"এই বারকোড অন্য পণ্যে ব্যবহৃত হয়েছে।",
 barcodeLocalFound:"আপনার পণ্য তালিকায় মিল পাওয়া গেছে।",
 barcodeNotInInventory:"আপনার পণ্য তালিকায় এই বারকোড নেই। দাম দেখতে পণ্যটি তালিকায় যোগ করে বারকোড সংরক্ষণ করুন।",
 savedSellPrice:"আপনার সংরক্ষিত বিক্রয়মূল্য",
 barcodeTitle:"বারকোড থেকে দাম খুঁজুন",barcodeDescription:"কোড স্ক্যান করে আপনার স্টক ও অনলাইনে পণ্যের দাম ও তথ্য দেখুন।",
 scanStart:"ক্যামেরা দিয়ে স্ক্যান",scanStop:"স্ক্যান বন্ধ",scanImage:"ছবি থেকে স্ক্যান",
 cameraHelp:"ক্যামেরা বা ছবি দিয়ে স্ক্যান করুন অথবা বারকোড নম্বর লিখুন।",
 barcodeLookupBtn:"দাম খুঁজুন",addToInventory:"পণ্য তালিকায় যোগ করুন",
 onlineSearching:"অনলাইন ডাটাবেসে পণ্যের তথ্য ও দাম খোঁজা হচ্ছে...",
 onlineProductFound:"অনলাইনে পণ্যের তথ্য পাওয়া গেছে।",
 onlineProductNotFound:"অনলাইন ডাটাবেসে এই বারকোডের সরাসরি তথ্য পাওয়া যায়নি; নিচের Google বাটনে খুঁজুন।",
 onlinePriceRange:"অনুমানিত দাম",imageScanning:"ছবি থেকে বারকোড পড়া হচ্ছে...",
 imageScanFailed:"ছবিতে কোনো বারকোড পাওয়া যায়নি। পরিষ্কার ছবি দিন অথবা নম্বর লিখুন।",
 barcodeInvalid:"সঠিক বারকোড নম্বর লিখুন।",
 cameraSecure:"ক্যামেরার জন্য HTTPS বা localhost-এ অ্যাপ খুলুন।",
 cameraUnsupported:"এই ব্রাউজারে স্বয়ংক্রিয় বারকোড স্ক্যান নেই। নম্বরটি লিখুন।",
 cameraNoFormats:"এই ব্রাউজারে সমর্থিত বারকোড ফরম্যাট নেই। নম্বরটি লিখুন।",
 cameraPermission:"ক্যামেরার অনুমতি দিন, তারপর আবার চেষ্টা করুন।",
 cameraNotFound:"কোনো ক্যামেরা পাওয়া যায়নি। বারকোড নম্বর লিখুন।",
 cameraError:"ক্যামেরা চালু হয়নি: ",cameraSearching:"বারকোড খোঁজা হচ্ছে...",
 cameraStopped:"স্ক্যান বন্ধ হয়েছে।",cameraResult:"বারকোড পাওয়া গেছে। নিচে ফলাফল দেখুন।",
 scanFailed:"বারকোড স্ক্যান করা যায়নি: ",barcodePlaceholder:"বারকোড নম্বর লিখুন",
 googlePriceSearch:"Google-এ দাম খুঁজুন",googleShopping:"Google Shopping",
 googleImages:"Google Images-এ ছবি দেখুন",googleProductDetails:"Google-এ পণ্যের তথ্য দেখুন",
 codeLabel:"বারকোড:",priceDisclaimer:"Google-এর ফলাফল অঞ্চল ও পণ্যভেদে ভিন্ন হতে পারে; দাম নিশ্চিত নয়।",
 photoTitle:"অনলাইনে পণ্যের ছবি",photoDescription:"বারকোড নম্বর দিয়ে Google Images-এ পণ্যের ছবি খুঁজুন।",
 photoSearch:"পণ্যের ছবি খুঁজুন",photoFromScanHint:"বারকোড স্ক্যান পেজে স্ক্যান করা নম্বর এখানে স্বয়ংক্রিয়ভাবে আসবে।"
});
Object.assign(translations.en,{
 barcodeMenu:"Barcode price",photoMenu:"Product photos",optionalBarcode:"Barcode number (optional)",
 saveBarcode:"Set barcode",barcodePrompt:"Enter the barcode number for this product:",
 barcodeRequired:"Enter a barcode number.",barcodeDuplicate:"This barcode is already assigned to another product.",
 barcodeLocalFound:"A match was found in your product list.",
 barcodeNotInInventory:"This barcode is not in your product list. Add the product and save its barcode to see your price.",
 savedSellPrice:"Your saved selling price",
 barcodeTitle:"Find a price by barcode",barcodeDescription:"Scan a code to check your inventory and online product prices.",
 scanStart:"Scan with camera",scanStop:"Stop scanning",scanImage:"Scan from image",
 cameraHelp:"Scan using your camera or an image, or enter the barcode number.",
 barcodeLookupBtn:"Find Price",addToInventory:"Add to Inventory",
 onlineSearching:"Searching online product database for details and price...",
 onlineProductFound:"Product details found online.",
 onlineProductNotFound:"No direct match in the online database; try the Google links below.",
 onlinePriceRange:"Estimated price",imageScanning:"Reading barcode from image...",
 imageScanFailed:"No barcode detected in that image. Try a clearer photo or enter the code.",
 barcodeInvalid:"Enter a valid barcode number.",
 cameraSecure:"Open the app on HTTPS or localhost to use the camera.",
 cameraUnsupported:"Automatic barcode scanning is not supported in this browser. Enter the code instead.",
 cameraNoFormats:"This browser has no supported barcode formats. Enter the code instead.",
 cameraPermission:"Allow camera access, then try again.",
 cameraNotFound:"No camera was found. Enter the barcode number instead.",
 cameraError:"Could not start the camera: ",cameraSearching:"Looking for a barcode...",
 cameraStopped:"Scanning stopped.",cameraResult:"Barcode detected. Results are shown below.",
 scanFailed:"Could not scan the barcode: ",barcodePlaceholder:"Enter barcode number",
 googlePriceSearch:"Find price on Google",googleShopping:"Google Shopping",
 googleImages:"View photos on Google Images",googleProductDetails:"View product details on Google",
 codeLabel:"Barcode:",priceDisclaimer:"Google results vary by region and product; prices are not guaranteed.",
 photoTitle:"Product photos online",photoDescription:"Search Google Images for a product using its barcode.",
 photoSearch:"Find product photos",photoFromScanHint:"A code scanned on the barcode page will appear here automatically."
});
Object.assign(translations.bn,{
 onlineProductsMenu:"অনলাইন পণ্য",onlineCatalogTitle:"অনলাইন পণ্য",onlineCatalogDescription:"All (সকল জেলা)-এ প্রকাশিত পণ্যের তালিকা দেখুন।",
 onlineSettingsTitle:"অনলাইন পণ্য তালিকা",onlinePublishToggle:"আমার পণ্য অনলাইনে দেখান",
 onlinePublishHint:"চালু করলে সবাই অনলাইন তালিকায় আপনার পণ্যের নাম, ছবি ও দাম দেখতে পারবে।",
 selectBusinessDistrict:"আপনার ব্যবসার জেলা",selectDistrict:"জেলা",onlineChooseDistrict:"পণ্য দেখতে All (সকল জেলা) নির্বাচন করুন।",
 onlineLoading:"পণ্য তালিকা লোড হচ্ছে...",onlineNoProducts:"কোনো অনলাইন পণ্য নেই।",
 onlineLoadError:"অনলাইন পণ্য লোড করা যায়নি: ",onlineFoundProducts:"পণ্য পাওয়া গেছে: {count}",
 onlinePublishError:"পণ্য অনলাইনে প্রকাশ করা যায়নি: ",
 onlineSettingsError:"সেটিং সেভ করা যায়নি: ",onlineSettingsLoadError:"অনলাইন সেটিং লোড করা যায়নি: ",
 onlineProductsPublished:"পণ্য অনলাইনে প্রকাশিত হয়েছে।",onlineProductsUnpublished:"নতুন পণ্য স্বয়ংক্রিয়ভাবে অনলাইনে প্রকাশ বন্ধ হয়েছে (আগে প্রকাশিত পণ্য তালিকায় থাকবে)।",
 onlineCatalogHint:"শুধু প্রকাশিত পণ্যের নাম, ছবি ও বিক্রয়মূল্য দেখানো হয়।",
 updateBtn:"আপডেট",onlineUploaderOnlyError:"শুধুমাত্র যিনি পণ্যটি আপলোড করেছেন তিনিই এটি আপডেট করতে পারবেন।"
});
Object.assign(translations.en,{
 onlineProductsMenu:"Online products",onlineCatalogTitle:"Online products",onlineCatalogDescription:"View published products across All (সকল জেলা).",
 onlineSettingsTitle:"Online product listing",onlinePublishToggle:"Show my products online",
 onlinePublishHint:"When enabled, anyone can see your product names, photos, and prices in the online list.",
 selectBusinessDistrict:"Your business district",selectDistrict:"District",onlineChooseDistrict:"Select All (সকল জেলা) to view products.",
 onlineLoading:"Loading products...",onlineNoProducts:"No online products are listed yet.",
 onlineLoadError:"Could not load online products: ",onlineFoundProducts:"Products found: {count}",
 onlinePublishError:"Could not publish products online: ",
 onlineSettingsError:"Could not save settings: ",onlineSettingsLoadError:"Could not load online settings: ",
 onlineProductsPublished:"Products are now listed online.",onlineProductsUnpublished:"Auto-publishing new products is off (previously listed products stay online).",
 onlineCatalogHint:"Only published product names, photos, and selling prices are shown.",
 updateBtn:"Update",onlineUploaderOnlyError:"Only the user who uploaded this product can update it."
});
Object.assign(translations.bn,{
 edit:"এডিট",editProduct:"পণ্য এডিট / পরিবর্তন করুন",saveChanges:"পরিবর্তন সেভ করুন",
 productImageEdit:"পণ্যের ছবি (পরিবর্তন করতে চাইলে নতুন ছবি দিন):",
 currentProductImage:"বর্তমান / নির্বাচিত ছবি",removeImage:"ছবি মুছুন",
 productTargetList:"কোন তালিকায় যোগ হবে:",
 productAdded:"পণ্য সফলভাবে যোগ করা হয়েছে।",
 productUpdated:"পণ্যের তথ্য সফলভাবে আপডেট হয়েছে।",
 imageTooLarge:"ছবির আকার অনেক বড়। অনুগ্রহ করে ছোট ছবি নির্বাচন করুন।"
});
Object.assign(translations.en,{
 edit:"Edit",editProduct:"Edit Product",saveChanges:"Save Changes",
 productImageEdit:"Product Image (choose a new file to change):",
 currentProductImage:"Current / selected image",removeImage:"Remove image",
 productTargetList:"Add to section:",
 productAdded:"Product added successfully.",
 productUpdated:"Product updated successfully.",
 imageTooLarge:"Image file is too large. Please choose a smaller photo."
});
Object.assign(translations.bn,{
 pdfTitle:"সেরা বিজনেস হাব - মাসিক বিক্রয় রিপোর্ট",
 pdfUser:"ব্যবহারকারী",
 pdfDate:"রিপোর্টের তারিখ",
 pdfBusiness:"ব্যবসার নাম",
 pdfTotalSales:"মোট বিক্রির পরিমাণ",
 pdfTotalProfit:"মোট লাভের পরিমাণ",
 pdfNoSales:"কোনো বিক্রির তথ্য পাওয়া যায়নি।",
 pdfPage:"পৃষ্ঠা",
 pdfError:"রিপোর্ট তৈরি করা যায়নি: "
});
Object.assign(translations.en,{
 pdfTitle:"Sera Business Hub - Monthly Sales Report",
 pdfUser:"User Name",
 pdfDate:"Report Date",
 pdfBusiness:"Business Name",
 pdfTotalSales:"Total Sales Amount",
 pdfTotalProfit:"Total Profit Amount",
 pdfNoSales:"No sales records found.",
 pdfPage:"Page",
 pdfError:"Could not generate PDF report: "
});
Object.assign(translations.bn,{
 cloudStorageMenu:"ক্লাউড স্টোরেজ",cloudTitle:"ক্লাউড স্টোরেজ",cloudSubtitle:"নিরাপদ ফাইল আপলোড, ফোল্ডার, প্রিভিউ এবং ৭ দিনের শেয়ার লিংক।",
 cloudOpenStandalone:"আলাদা উইন্ডো",cloudQuotaLabel:"মোট স্টোরেজ কোটা: ১০ GB",cloudDropTitle:"ফাইল নির্বাচন করুন বা এখানে টেনে আনুন",
 cloudDropHint:"প্রতি ফাইল সর্বোচ্চ ৫০ MB (ছবি, ভিডিও, PDF, ডকুমেন্ট)।",cloudUpload:"আপলোড",cloudFolderPlaceholder:"নতুন ফোল্ডারের নাম",
 cloudNewFolder:"নতুন ফোল্ডার",cloudSearchPlaceholder:"ফাইল বা ফোল্ডার খুঁজুন...",cloudHome:"মূল ফোল্ডার",cloudRefresh:"রিফ্রেশ",
 cloudClose:"বন্ধ করুন",cloudEmptyFolder:"এই ফোল্ডার খালি।",cloudSelectFile:"আগে ফাইল নির্বাচন করুন।",
 cloudUploading:"আপলোড হচ্ছে: ",cloudUploadDone:"আপলোড সম্পন্ন হয়েছে।",cloudMaxSize:"সর্বোচ্চ ৫০ MB ফাইল আপলোড করা যাবে।",
 cloudPreview:"প্রিভিউ",cloudDownload:"ডাউনলোড",cloudShare:"শেয়ার",cloudFolder:"ফোল্ডার",cloudOpen:"খুলুন",
 cloudShareCopied:"৭ দিনের শেয়ার লিংক তৈরি হয়েছে: ",cloudDeleteConfirm:"স্থায়ীভাবে মুছে ফেলবেন?",cloudNoPreview:"এই ফাইলের প্রিভিউ নেই; ডাউনলোড ব্যবহার করুন।",
 cloudLocalWorkspace:"লোকাল ওয়ার্কস্পেস (ক্লাউড স্টোরেজ)"
});
Object.assign(translations.en,{
 cloudStorageMenu:"Cloud Storage",cloudTitle:"Cloud Storage",cloudSubtitle:"Secure file uploads, folders, previews, and 7-day share links.",
 cloudOpenStandalone:"Standalone view",cloudQuotaLabel:"Total storage quota: 10 GB",cloudDropTitle:"Choose files or drag and drop here",
 cloudDropHint:"Up to 50 MB per file (images, videos, PDF, documents).",cloudUpload:"Upload",cloudFolderPlaceholder:"New folder name",
 cloudNewFolder:"New Folder",cloudSearchPlaceholder:"Search files or folders...",cloudHome:"My Drive",cloudRefresh:"Refresh",
 cloudClose:"Close",cloudEmptyFolder:"This folder is empty.",cloudSelectFile:"Please choose a file first.",
 cloudUploading:"Uploading: ",cloudUploadDone:"Upload complete.",cloudMaxSize:"Maximum file size is 50 MB.",
 cloudPreview:"Preview",cloudDownload:"Download",cloudShare:"Share",cloudFolder:"Folder",cloudOpen:"Open",
 cloudShareCopied:"7-day share link created: ",cloudDeleteConfirm:"Permanently delete this item?",cloudNoPreview:"Preview is unavailable for this file; use Download instead.",
 cloudLocalWorkspace:"Local Workspace (Cloud Storage)"
});
Object.assign(translations.bn,{
 aiAgentMenu:"AI Agent (Jarvis)",jarvisTitle:"AI Agent — Jarvis",
 jarvisSubtitle:"ভয়েস ও টেক্সটে আপনার ব্যবসার সব হিসাব, স্টক ও কাজ পরিচালনা করুন।",
 jarvisSearchOn:"ওয়েব সার্চ চালু",jarvisSearchOff:"ওয়েব সার্চ বন্ধ",jarvisMemoryBtn:"মেমোরি",
 jarvisMemoryTitle:"Jarvis দীর্ঘমেয়াদী মেমোরি",
 jarvisMemoryHint:"আপনার গুরুত্বপূর্ণ ব্যবসার নিয়ম, পছন্দ বা রিমাইন্ডার এখানে সেভ করলে Jarvis সবসময় মনে রাখবে।",
 jarvisMemNotes:"নোট",jarvisMemProjects:"প্রজেক্ট",jarvisMemPrefs:"পছন্দ",jarvisMemReminders:"রিমাইন্ডার",
 jarvisMemoryPlaceholder:"যেমন: আমার দোকানের নাম সেরা এন্টারপ্রাইজ...",jarvisMemorySave:"মেমোরি সেভ",
 jarvisMemoryEmpty:"এখনো কোনো মেমোরি সেভ করা হয়নি।",
 jarvisFileTooLarge:"সর্বোচ্চ ৬ MB পর্যন্ত ফাইল সংযুক্ত করা যাবে।",
 jarvisSources:"তথ্যসূত্র",
 jarvisVoiceOff:"ভয়েস বন্ধ",jarvisVoiceOn:"ভয়েস চালু",jarvisClear:"চ্যাট মুছুন",
 jarvisChipData:"ব্যবসার সারসংক্ষেপ",jarvisChipStock:"কম স্টক ও প্ল্যান",
 jarvisChipWallet:"বিকাশ ও নগদ অডিট",jarvisChipDue:"বাকি তাগাদা মেসেজ",
 jarvisChipFile:"রসিদ / ফাইল বিশ্লেষণ",jarvisChipSearch:"লাইভ ওয়েব সার্চ",
 jarvisPlaceholder:"Jarvis-কে বলুন বা ছবি/ফাইল সংযুক্ত করুন (যেমন: বিক্রি, বাকি, বিকাশ বা সার্চ)...",
 jarvisSend:"পাঠান",jarvisThinking:"Jarvis চিন্তা করছে...",jarvisCopy:"কপি",jarvisCopied:"কপি হয়েছে",
 jarvisWelcome:"Online — Mark LVIII ready. ভয়েস বা টেক্সটে কমান্ড দিন।",
 jarvisPromptData:"আমার বর্তমান ব্যবসা, স্টক, বিক্রি, লাভ, বিকাশ/নগদ ও বাকি হিসাবের পরিষ্কার বিশ্লেষণ এবং আজকের করণীয় বলো।",
 jarvisPromptStock:"আমার দোকানে কোন কোন পণ্যের স্টক কম আছে তা দেখো এবং রিস্টক ও বিক্রির সহজ প্ল্যান তৈরি করে দাও।",
 jarvisPromptWallet:"আমার বর্তমান বিকাশ ও নগদ এজেন্ট হিসাব ও পেমেন্টগুলোর অডিট করে করণীয় পরামর্শ দাও।",
 jarvisPromptDue:"বাকি খাতার গ্রাহকদের পাঠানোর জন্য ভদ্র ও পেশাদার বাংলা তাগাদা মেসেজের টেমপ্লেট লিখে দাও।",
 jarvisPromptFile:"সংযুক্ত ফাইল বা রসিদটি বিশ্লেষণ করো (অথবা ফাইল না থাকলে কী কী ফাইল আমি তোমাকে দিতে পারি তা বলো)।",
 jarvisPromptSearch:"বাংলাদেশে ছোট ইলেকট্রনিক্স ও কম্পিউটার দোকানের বিক্রি ও কাস্টমার বাড়ানোর আধুনিক কার্যকর উপায় খুঁজো।",
 jarvisLiveProducts:"পণ্য",jarvisLiveSales:"বিক্রি",jarvisLiveDue:"বাকি",jarvisLiveBkash:"বিকাশ ব্যালেন্স",jarvisLiveNagad:"নগদ ব্যালেন্স",
 confirmAction:"নিশ্চিত করুন",dialogConfirmTitle:"নিশ্চিত করুন",dialogPromptTitle:"তথ্য দিন",
 jarvisVoiceUnsupported:"এই ব্রাউজারে ভয়েস ইনপুট সমর্থিত নয়।",jarvisYou:"আপনি",
 jarvisHudOpenBtn:"HUD কমান্ড সেন্টার",jarvisHudTitle:"JARVIS AI কমান্ড সেন্টার",
 jarvisHudSubtitle:"ভয়েস ও টেক্সটে সেরা বিজনেস হাব পরিচালনা করুন",
 jarvisStateIdle:"প্রস্তুত",jarvisStateListening:"শুনছি...",jarvisStateThinking:"বিশ্লেষণ করছি...",
 jarvisStateSpeaking:"উত্তর বলছি...",jarvisStateLocked:"স্ক্রিন লকড",
 jarvisTranscriptLabel:"লাইভ ভয়েস ট্রান্সক্রিপশন",jarvisTranscriptPlaceholder:"মাইক বাটনে চাপ দিয়ে বাংলা, বাংলিশ বা ইংরেজিতে বলুন...",
 jarvisActionLogTitle:"অ্যাকশন এক্সিকিউশন লগ",jarvisActionLogEmpty:"এখনো কোনো অ্যাকশন চালানো হয়নি।",
 jarvisCancelTimer:"বাতিল করুন",jarvisLockScreenTitle:"ওয়ার্কস্পেস স্ক্রিন লকড",
 jarvisUnlockBtn:"ওয়ার্কস্পেস আনলক করুন",
 jarvisCmdMouse:"নতুন প্রোডাক্ট: মাউস",jarvisCmdPrintCopy:"৫০ প্রিন্ট + ২০ ফটোকপি",
 jarvisCmdDueCheck:"বাকি হিসাব দেখুন",jarvisCmdWallet:"বিকাশ/নগদ কমিশন",
 jarvisCmdProfit:"আজকের লাভ-ক্ষতি",jarvisCmdClosePopups:"পপআপ বন্ধ করুন",
 jarvisCmdLockTimer:"১ মিনিট স্ক্রিন লক",
 jarvisCameraBtn:"ক্যামেরা",jarvisScreenBtn:"স্ক্রিন",
 jarvisVisionFeedLabel:"লাইভ ভিশন ফিড",jarvisVisionSnapBtn:"দেখে বিশ্লেষণ",
 jarvisVisionStopBtn:"বন্ধ",jarvisCameraFlipBtn:"ক্যামেরা বদল",
 jarvisCmdVision:"স্ক্রিন ক্যাপচার ও বিশ্লেষণ",
 jarvisAlwaysOnOff:"সবসময় অ্যাক্টিভ",jarvisAlwaysOnOn:"সবসময় অ্যাক্টিভ চালু",
 jarvisPipBtn:"ভাসমান উইন্ডো",
 jarvisStateStandby:"সবসময় অ্যাক্টিভ (জার্ভিস বলুন)",
 jarvisQuickActionsTitle:"দ্রুত নির্দেশ",
 jarvisSettingsBtn:"সেটিংস",jarvisSettingsTitle:"Jarvis সেটিংস ও কন্ট্রোল",
 jarvisSettingsBrainGroup:"AI ব্রেন (Brain)",jarvisBrainAuto:"স্বয়ংক্রিয় (সক্রিয় ব্রেন)",
 jarvisSettingsVoiceGroup:"ভয়েস ও কণ্ঠস্বর",
 jarvisSettingsToolsGroup:"মোড, ভিশন ও মেমোরি",
 jarvisSettingsActionsGroup:"কমান্ড ও চ্যাট",
 jarvisBargeInOn:"কথার মাঝে থামানো",jarvisBargeInOff:"থামানো বন্ধ",
 jarvisRoutinesBtn:"রুটিন ও টাস্ক",
 jarvisRoutinesTitle:"স্বয়ংক্রিয় রুটিন ও ব্যাকগ্রাউন্ড টাস্ক",
 jarvisRoutinesHint:"প্রতিদিনের ব্রিফিং, নির্ধারিত অডিট বা ব্যাকগ্রাউন্ড রিসার্চ টাস্ক এখান থেকে বা ভয়েস কমান্ডে পরিচালনা করুন।",
 jarvisRoutinesSubhead:"নির্ধারিত রুটিন (Routines)",
 jarvisRoutinePresetBtn:"+ সকাল ৯:০০ ব্রিফিং",
 jarvisRoutineTitlePh:"রুটিনের নাম (যেমন: সকালের ব্রিফিং)",
 jarvisRoutinePromptPh:"কী করতে হবে (যেমন: আজকের বিক্রি, কম স্টক ও বাকি সারসংক্ষেপ দাও)",
 jarvisSchedDaily:"প্রতিদিন",jarvisSchedWeekly:"প্রতি সপ্তাহে",jarvisSchedInterval:"প্রতি মিনিট পরপর",
 jarvisRoutineAddBtn:"রুটিন যোগ করুন",
 jarvisBgTasksSubhead:"ব্যাকগ্রাউন্ড টাস্ক কিউ",
 jarvisBgClearBtn:"সম্পন্ন মুছুন",
 jarvisBgTitlePh:"টাস্ক শিরোনাম (যেমন: দোকানের স্টক ও বাকি অডিট)",
 jarvisBgPromptPh:"ব্যাকগ্রাউন্ডে কী রিসার্চ বা বিশ্লেষণ করবে...",
 jarvisBgQueueBtn:"কিউতে দিন",
 jarvisRoutinesEmpty:"এখনো কোনো রুটিন নেই। সকালের ব্রিফিং যোগ করুন।",
 jarvisBgEmpty:"ব্যাকগ্রাউন্ড কিউতে কোনো টাস্ক নেই।",
 jarvisListenBtn:"শুনুন",jarvisStageOpenUrl:"লিংক খুলুন"
});
Object.assign(translations.en,{
 aiAgentMenu:"AI Agent (Jarvis)",jarvisTitle:"AI Agent — Jarvis",
 jarvisSubtitle:"All-in-one AI co-pilot for inventory, sales, dues & accounts.",
 jarvisSearchOn:"Web Search On",jarvisSearchOff:"Web Search Off",jarvisMemoryBtn:"Memory",
 jarvisMemoryTitle:"Jarvis Long-Term Memory",
 jarvisMemoryHint:"Save key business rules, preferences, or reminders here so Jarvis always remembers them.",
 jarvisMemNotes:"Notes",jarvisMemProjects:"Projects",jarvisMemPrefs:"Preferences",jarvisMemReminders:"Reminders",
 jarvisMemoryPlaceholder:"e.g. My shop name is Sera Enterprise...",jarvisMemorySave:"Save Memory",
 jarvisMemoryEmpty:"No saved memories yet.",
 jarvisFileTooLarge:"Please choose a file up to 6 MB.",
 jarvisSources:"Sources",
 jarvisVoiceOff:"Voice Off",jarvisVoiceOn:"Voice On",jarvisClear:"Clear Chat",
 jarvisChipData:"Business Summary",jarvisChipStock:"Low Stock & Plan",
 jarvisChipWallet:"bKash & Nagad Audit",jarvisChipDue:"Due Reminder Draft",
 jarvisChipFile:"Receipt / File Scan",jarvisChipSearch:"Live Web Search",
 jarvisPlaceholder:"Ask Jarvis or attach a file/photo (sales, dues, bKash, or search)...",
 jarvisSend:"Send",jarvisThinking:"Jarvis is thinking...",jarvisCopy:"Copy",jarvisCopied:"Copied",
 jarvisWelcome:"Online — Mark LVIII ready. Issue a voice or text command.",
 jarvisPromptData:"Analyze my current business inventory, sales, profit, bKash/Nagad balances, and due ledger, and suggest next actions.",
 jarvisPromptStock:"Check which products are low on stock and suggest a practical restocking and sales priority plan.",
 jarvisPromptWallet:"Audit my current bKash and Nagad agent numbers and recommend cash-flow improvements.",
 jarvisPromptDue:"Write polite and professional customer due reminder messages I can send via SMS or WhatsApp.",
 jarvisPromptFile:"Analyze my attached receipt or file if present, or summarize what insights you can extract from files and photos.",
 jarvisPromptSearch:"Search for practical digital marketing and customer retention tips for small electronics and computer shops.",
 jarvisLiveProducts:"Products",jarvisLiveSales:"Sales",jarvisLiveDue:"Due",jarvisLiveBkash:"bKash Bal",jarvisLiveNagad:"Nagad Bal",
 confirmAction:"Confirm",dialogConfirmTitle:"Confirm Action",dialogPromptTitle:"Enter Details",
 jarvisVoiceUnsupported:"Voice input is not supported in this browser.",jarvisYou:"You",
 jarvisHudOpenBtn:"HUD Command Center",jarvisHudTitle:"JARVIS AI Command Center",
 jarvisHudSubtitle:"Voice & Text automation for Sera Business Hub",
 jarvisStateIdle:"Ready",jarvisStateListening:"Listening...",jarvisStateThinking:"Thinking...",
 jarvisStateSpeaking:"Speaking...",jarvisStateLocked:"Screen Locked",
 jarvisTranscriptLabel:"Live Voice Transcription",jarvisTranscriptPlaceholder:"Press the mic button and speak in Bengali, Banglish, or English...",
 jarvisActionLogTitle:"Action Execution Log",jarvisActionLogEmpty:"No workspace actions executed yet.",
 jarvisCancelTimer:"Cancel",jarvisLockScreenTitle:"Workspace Screen Locked",
 jarvisUnlockBtn:"Unlock Workspace",
 jarvisCmdMouse:"Add Product: Mouse",jarvisCmdPrintCopy:"50 Print + 20 Photocopy",
 jarvisCmdDueCheck:"Check Customer Dues",jarvisCmdWallet:"bKash & Nagad Status",
 jarvisCmdProfit:"Today Profit/Loss",jarvisCmdClosePopups:"Close Popups",
 jarvisCmdLockTimer:"1 Min Screen Lock",
 jarvisCameraBtn:"Camera",jarvisScreenBtn:"Screen",
 jarvisVisionFeedLabel:"Live Vision Feed",jarvisVisionSnapBtn:"Analyze View",
 jarvisVisionStopBtn:"Stop",jarvisCameraFlipBtn:"Flip Camera",
 jarvisCmdVision:"Capture & Analyze Screen",
 jarvisAlwaysOnOff:"Always-On",jarvisAlwaysOnOn:"Always-On Active",
 jarvisPipBtn:"Float Window",
 jarvisStateStandby:"Always Active (Say Jarvis)",
 jarvisQuickActionsTitle:"Quick Actions",
 jarvisSettingsBtn:"Settings",jarvisSettingsTitle:"Jarvis Settings & Controls",
 jarvisSettingsBrainGroup:"AI Brain",jarvisBrainAuto:"Auto (Active Brain)",
 jarvisSettingsVoiceGroup:"Voice & Speech",
 jarvisSettingsToolsGroup:"Modes, Vision & Memory",
 jarvisSettingsActionsGroup:"Command & Chat",
 jarvisBargeInOn:"Voice Interrupt",jarvisBargeInOff:"Interrupt Off",
 jarvisRoutinesBtn:"Routines & Tasks",
 jarvisRoutinesTitle:"Automated Routines & Background Tasks",
 jarvisRoutinesHint:"Schedule recurring briefings, audits, or queue background research tasks by voice or below.",
 jarvisRoutinesSubhead:"Scheduled Routines",
 jarvisRoutinePresetBtn:"+ 09:00 Briefing",
 jarvisRoutineTitlePh:"Routine title (e.g. Morning Briefing)",
 jarvisRoutinePromptPh:"Prompt to run automatically...",
 jarvisSchedDaily:"Daily",jarvisSchedWeekly:"Weekly",jarvisSchedInterval:"Every N Minutes",
 jarvisRoutineAddBtn:"Add Routine",
 jarvisBgTasksSubhead:"Background Task Queue",
 jarvisBgClearBtn:"Clear Done",
 jarvisBgTitlePh:"Task title (e.g. Stock & Due Audit)",
 jarvisBgPromptPh:"Research or deep analysis prompt...",
 jarvisBgQueueBtn:"Queue Task",
 jarvisRoutinesEmpty:"No routines scheduled yet. Add a morning briefing.",
 jarvisBgEmpty:"No background tasks queued yet.",
 jarvisListenBtn:"Listen",jarvisStageOpenUrl:"Open Link"
});
Object.assign(translations.bn,{
 paymentMethod:"পেমেন্ট মাধ্যম",payCash:"হাতে নগদ টাকা (Cash)",payBkash:"বিকাশ (bKash)",payNagad:"নগদ অ্যাকাউন্ট (Nagad)",payDue:"বাকি",
 cashSales:"নগদ বিক্রি",bkashSales:"বিকাশ পেমেন্ট",nagadSales:"নগদ পেমেন্ট",
 sellModalTitle:"বিক্রি ও পেমেন্ট মেথড",confirmSale:"বিক্রি সম্পন্ন করুন",
 customerWalletPhone:"কাস্টমারের বিকাশ/নগদ নম্বর (ঐচ্ছিক)",trxIdPlaceholder:"Transaction ID / TrxID (ঐচ্ছিক)",
 copyNumber:"কপি",copiedNumber:"কপি হয়েছে",
 paymentMethodsTitle:"পেমেন্ট মেথড (bKash ও Nagad)",shopBkashNumber:"দোকানের বিকাশ নম্বর",shopNagadNumber:"দোকানের নগদ নম্বর",
 accountPersonal:"পার্সোনাল (Personal)",accountMerchant:"মার্চেন্ট (Merchant)",accountAgent:"এজেন্ট (Agent)",
 noPaymentNumberSet:"সেটিং থেকে দোকানের বিকাশ/নগদ নম্বর সেট করা হয়নি",shopPaymentLabel:"দোকানের নম্বর",
 pdfPaymentMethod:"পেমেন্ট",markPaid:"পরিশোধ",dueNameRequired:"বাকি বিক্রির জন্য কাস্টমারের নাম লিখুন।",invalidSellQty:"সঠিক পরিমাণ লিখুন (স্টকের বেশি নয়)।",
 mobTabHome:"হোম",mobTabProducts:"পণ্য",mobTabJarvis:"JARVIS",mobTabDue:"বাকি",mobTabMenu:"মেনু",mobAllMenusTitle:"সব মেনু ও টুলস",
 mobTabHisab:"হিসাব",mobTabScan:"স্ক্যান",mobTabJarvisAi:"Jarvis AI",
 mobProfitShort:"লাভ",mobCashLabel:"হাতে নগদ",mobBkashLabel:"বিকাশ",mobNagadLabel:"নগদ অ্যাকাউন্ট",
 mobElectronicsShort:"ইলেকট্রনিক্স",mobMoreLabel:"আরও",unitCount:"টি",themeLabel:"থিম",invalidAmount:"সঠিক টাকার পরিমাণ লিখুন।",
 quickDueBtn:"বাকি দিন",quickDueModalTitle:"দ্রুত বাকি দিন (পণ্য / অন্যান্য)",
 quickDueModeProduct:"পণ্য বাকি",quickDueModeOther:"অন্য বাকি",
 quickDueSelectProduct:"পণ্য নির্বাচন করুন",quickDueSearchPh:"পণ্যের নাম লিখে খুঁজুন...",
 quickDueNoStockProduct:"স্টকে কোনো পণ্য নেই — 'অন্য বাকি' ব্যবহার করুন।",
 mobileOptionalPh:"মোবাইল নম্বর (ঐচ্ছিক)",quickDueNotePh:"নোট / বিবরণ (যেমন: সার্ভিস, ধার, পণ্য...)",
 quickDueSubmitBtn:"বাকি সেভ করুন",quickDueDefaultOtherNote:"অন্যান্য বাকি",
 quickDueSavedMsg:"বাকি হিসাব সফলভাবে সংরক্ষিত হয়েছে!",
 duePageSubtitle:"কাস্টমার ভিত্তিক বাকি হিসাব, জমা, সংশোধন, রসিদ ও রিমাইন্ডার",
 dueReceivePayment:"টাকা জমা নিন",
 dueQuickEntryTitle:"নতুন বাকি বা টাকা জমা লিখুন",
 dueAutoGroupHint:"একই মোবাইল নম্বর বা নামে লেনদেন করলে স্বয়ংক্রিয়ভাবে একই হিসাবে যুক্ত হবে।",
 dueEntryTypeDue:"বাকি দিন (+)",
 dueEntryTypePayment:"টাকা জমা নিন (-)",
 dueTabCustomers:"কাস্টমার হিসাব",
 dueTabTransactions:"সব লেনদেন",
 dueSearchPh:"নাম, মোবাইল, রসিদ বা নোট খুঁজুন...",
 dueFilterAll:"সব অবস্থা",
 dueFilterUnpaid:"বাকি আছে",
 dueFilterPaid:"পরিশোধিত",
 duePeriod30d:"গত ৩০ দিন",
 dueExportPdf:"সব কাস্টমার PDF",
 dueExportAllPdf:"সব কাস্টমার PDF",
 dueCustomerPdf:"কাস্টমার PDF",
 dueEntryDates:"প্রতিটি এন্ট্রির তারিখ",
 dueExportExcel:"Excel",
 dueCurrentBalance:"বর্তমান বাকি",
 dueFillFull:"পুরো টাকা বসান",
 duePayAmountLabel:"জমার পরিমাণ (৳)",
 dueDateTimeLabel:"তারিখ ও সময়",
 dueConfirmPayment:"জমা নিশ্চিত করুন",
 dueEditTitle:"লেনদেন সংশোধন",
 dueReceiptTitle:"ডিজিটাল রসিদ",
 dueTotalOutstanding:"মোট বকেয়া (বাকি)",
 dueTotalCredit:"মোট বাকি দেওয়া",
 dueTotalCollected:"মোট জমা / আদায়",
 dueCustomersCount:"বাকি কাস্টমার",
 dueAllCustomers:"মোট কাস্টমার",
 dueRunningBal:"অবশিষ্ট বাকি",
 dueStatementBtn:"খাতা",
 dueReceiptBtn:"রসিদ",
 dueEditBtn:"সংশোধন",
 dueCopyReminder:"কপি",
 dueReminderCopied:"রিমাইন্ডার মেসেজ কপি হয়েছে!",
 dueNoPhone:"এই কাস্টমারের মোবাইল নম্বর নেই।",
 duePaymentSaved:"জমা সংরক্ষিত হয়েছে!",
 dueUpdatedMsg:"লেনদেন সংশোধিত হয়েছে!",
 dueZeroSettled:"পরিশোধিত (৳0 বাকি)",
 dueAfterPayPreview:"এই জমার পর অবশিষ্ট বাকি থাকবে:",
 dueNoMatch:"কোনো মিল পাওয়া যায়নি।",
 duePrintReceipt:"প্রিন্ট করুন",
 dueDownloadPdf:"PDF ডাউনলোড",
 dueLastActivity:"সর্বশেষ লেনদেন",
 dueReceiptNo:"রসিদ নং"
});
Object.assign(translations.en,{
 paymentMethod:"Payment Method",payCash:"Cash in hand",payBkash:"bKash account",payNagad:"Nagad account",payDue:"Due",
 cashSales:"Cash Sales",bkashSales:"bKash Payments",nagadSales:"Nagad Payments",
 sellModalTitle:"Sell & Payment Method",confirmSale:"Confirm Sale",
 customerWalletPhone:"Customer bKash/Nagad number (optional)",trxIdPlaceholder:"Transaction ID / TrxID (optional)",
 copyNumber:"Copy",copiedNumber:"Copied",
 paymentMethodsTitle:"Payment Methods (bKash & Nagad)",shopBkashNumber:"Shop bKash Number",shopNagadNumber:"Shop Nagad Number",
 accountPersonal:"Personal",accountMerchant:"Merchant",accountAgent:"Agent",
 noPaymentNumberSet:"No shop payment number configured in Settings",shopPaymentLabel:"Shop Number",
 pdfPaymentMethod:"Payment",markPaid:"Mark Paid",dueNameRequired:"Enter customer name for due sale.",invalidSellQty:"Enter a valid quantity within available stock.",
 mobTabHome:"Home",mobTabProducts:"Products",mobTabJarvis:"JARVIS",mobTabDue:"Due",mobTabMenu:"Menu",mobAllMenusTitle:"All Menus & Tools",
 mobTabHisab:"Ledger",mobTabScan:"Scan",mobTabJarvisAi:"Jarvis AI",
 mobProfitShort:"Profit",mobCashLabel:"Cash in hand",mobBkashLabel:"bKash",mobNagadLabel:"Nagad account",
 mobElectronicsShort:"Electronics",mobMoreLabel:"More",unitCount:"pcs",themeLabel:"Theme",invalidAmount:"Please enter a valid amount.",
 quickDueBtn:"Give Due",quickDueModalTitle:"Quick Due (Product / Other)",
 quickDueModeProduct:"Product Due",quickDueModeOther:"Other Due",
 quickDueSelectProduct:"Select Product",quickDueSearchPh:"Search product by name...",
 quickDueNoStockProduct:"No products in stock — use 'Other Due'.",
 mobileOptionalPh:"Mobile number (optional)",quickDueNotePh:"Note / details (e.g. service, loan, item...)",
 quickDueSubmitBtn:"Save Due",quickDueDefaultOtherNote:"Other due",
 quickDueSavedMsg:"Due entry saved successfully!",
 duePageSubtitle:"Per-customer credit accounts, payments, edits, receipts & reminders",
 dueReceivePayment:"Receive Payment",
 dueQuickEntryTitle:"Add New Due or Payment",
 dueAutoGroupHint:"Entries with the same phone or name automatically combine into one account.",
 dueEntryTypeDue:"Give Due (+)",
 dueEntryTypePayment:"Receive Payment (-)",
 dueTabCustomers:"Customer Accounts",
 dueTabTransactions:"All Transactions",
 dueSearchPh:"Search name, phone, receipt or note...",
 dueFilterAll:"All Status",
 dueFilterUnpaid:"Has Due",
 dueFilterPaid:"Settled",
 duePeriod30d:"Last 30 days",
 dueExportPdf:"All Customers PDF",
 dueExportAllPdf:"All Customers PDF",
 dueCustomerPdf:"Customer PDF",
 dueEntryDates:"Every Entry Date",
 dueExportExcel:"Excel",
 dueCurrentBalance:"Current Due",
 dueFillFull:"Fill Full",
 duePayAmountLabel:"Payment Amount (Tk)",
 dueDateTimeLabel:"Date & Time",
 dueConfirmPayment:"Confirm Payment",
 dueEditTitle:"Edit Transaction",
 dueReceiptTitle:"Digital Receipt",
 dueTotalOutstanding:"Total Outstanding",
 dueTotalCredit:"Total Credit Given",
 dueTotalCollected:"Total Collected",
 dueCustomersCount:"Due Customers",
 dueAllCustomers:"Total Customers",
 dueRunningBal:"Balance",
 dueStatementBtn:"Ledger",
 dueReceiptBtn:"Receipt",
 dueEditBtn:"Edit",
 dueCopyReminder:"Copy",
 dueReminderCopied:"Reminder message copied!",
 dueNoPhone:"No mobile number saved for this customer.",
 duePaymentSaved:"Payment recorded!",
 dueUpdatedMsg:"Transaction updated!",
 dueZeroSettled:"Settled (৳0 due)",
 dueAfterPayPreview:"Remaining balance after payment:",
 dueNoMatch:"No matching records found.",
 duePrintReceipt:"Print",
 dueDownloadPdf:"Download PDF",
 dueLastActivity:"Last Activity",
 dueReceiptNo:"Receipt No"
});
Object.assign(translations.bn,{
 adminMenu:"অ্যাডমিন প্যানেল",adminTitle:"অ্যাডমিন প্যানেল",
 adminSubtitle:"ওয়েবসাইটের নোটিশ, ফিচার কন্ট্রোল, ফাইল মডারেশন ও ব্যবসার সারসংক্ষেপ পরিচালনা করুন।",
 adminLock:"লক করুন",adminSetupTitle:"প্রথমবার অ্যাডমিন সেটআপ",
 adminSetupHint:"আপনার ওয়েবসাইটের অ্যাডমিন প্যানেল সুরক্ষিত রাখতে প্রথমবার একটি পাসকোড সেট করুন।",
 adminLoginTitle:"অ্যাডমিন অ্যাক্সেস যাচাই",adminLoginHint:"অ্যাডমিন প্যানেল খুলতে আপনার অ্যাডমিন পাসকোড দিন।",
 adminSetupPlaceholder:"নতুন অ্যাডমিন পাসকোড (কমপক্ষে ৬ অক্ষর)",adminSetupConfirmPlaceholder:"পাসকোড নিশ্চিত করুন",
 adminSetupBtn:"অ্যাডমিন পাসকোড সেট ও চালু করুন",adminPassPlaceholder:"অ্যাডমিন পাসকোড লিখুন",
 adminLoginBtn:"প্যানেল খুলুন",adminGoogleUnlock:"Google অ্যাডমিন অ্যাকাউন্ট দিয়ে খুলুন",
 adminPassMismatch:"দুটি পাসকোড মেলেনি।",adminPassTooShort:"পাসকোড কমপক্ষে ৬ অক্ষরের হতে হবে।",
 adminTotalUsers:"ক্লাউড ইউজার",adminCloudUsage:"স্টোরেজ ব্যবহার",
 adminActiveShares:"শেয়ার লিংক",adminServicesStatus:"সার্ভার ও AI অবস্থা",
 adminSiteControls:"সাইট কন্ট্রোল ও নোটিশ",adminNoticeToggle:"সাইটে নোটিশ ব্যানার দেখান",
 adminNoticePlaceholder:"যেমন: আজ রাত ১০টায় দোকান বন্ধ থাকবে...",
 adminToneInfo:"তথ্য (Info)",adminToneSuccess:"সুখবর (Success)",adminToneWarning:"সতর্কতা (Warning)",
 adminMaintenanceToggle:"মেইনটেন্যান্স নোটিশ চালু করুন",adminMaintenancePlaceholder:"মেইনটেন্যান্স বার্তা (ঐচ্ছিক)",
 adminMaintenanceDefault:"সিস্টেম আপডেট / মেইনটেন্যান্স কাজ চলছে।",
 adminToggleCloud:"ক্লাউড ফাইল আপলোড চালু",adminToggleAi:"Jarvis AI চালু",adminToggleOnline:"অনলাইন পণ্য তালিকা চালু",
 adminSupportPhone:"হেল্পলাইন / সাপোর্ট ফোন",adminSupportEmail:"সাপোর্ট ইমেইল",
 adminSaveSite:"সেটিং সেভ করুন",adminSettingsSaved:"সাইট কন্ট্রোল সফলভাবে সেভ হয়েছে।",
 adminBusinessOverview:"ব্যবসার সারসংক্ষেপ ও ব্যাকআপ",adminLowStock:"কম স্টক সতর্কতা (≤ ৫টি)",
 adminNoLowStock:"সব পণ্যের স্টক পর্যাপ্ত আছে।",adminExportBackup:"JSON ব্যাকআপ ডাউনলোড",adminExportZip:"সম্পূর্ণ প্রজেক্ট ZIP ডাউনলোড",
 adminChangePassTitle:"অ্যাডমিন পাসকোড পরিবর্তন",adminChangePassBtn:"আপডেট",
 adminPassUpdated:"অ্যাডমিন পাসকোড আপডেট হয়েছে।",
 adminCloudModeration:"ক্লাউড স্টোরেজ ও ফাইল মডারেশন",adminAllFiles:"আপলোডকৃত ফাইলসমূহ",
 adminShareLinks:"সক্রিয় শেয়ার লিংক",adminAuditTitle:"অ্যাডমিন অ্যাক্টিভিটি লগ",
 adminDeleteFileConfirm:"ফাইলটি স্থায়ীভাবে মুছে ফেলবেন?",adminRevokeShareConfirm:"শেয়ার লিংকটি বাতিল করবেন?",
 adminRevokeBtn:"বাতিল",adminNoShares:"কোনো সক্রিয় শেয়ার লিংক নেই।",adminNoLogs:"কোনো অ্যাক্টিভিটি লগ নেই।",
 adminOwnerCol:"মালিক (UID)",adminSizeCol:"সাইজ",adminActionCol:"অ্যাকশন",adminExpiryCol:"মেয়াদ",adminDetailsCol:"বিবরণ",
 adminActive:"চালু",adminDisabled:"বন্ধ",adminCloudUsersCount:"ইউজার",adminFilesLabel:"ফাইল"
});
Object.assign(translations.en,{
 adminMenu:"Admin Panel",adminTitle:"Admin Panel",
 adminSubtitle:"Manage site notices, feature controls, cloud moderation, and live business overview.",
 adminLock:"Lock Panel",adminSetupTitle:"Initial Admin Setup",
 adminSetupHint:"Set an initial admin passcode to protect and activate your website admin panel.",
 adminLoginTitle:"Verify Admin Access",adminLoginHint:"Enter your admin passcode to unlock the Admin Panel.",
 adminSetupPlaceholder:"New admin passcode (min 6 chars)",adminSetupConfirmPlaceholder:"Confirm passcode",
 adminSetupBtn:"Set & Activate Admin Passcode",adminPassPlaceholder:"Enter admin passcode",
 adminLoginBtn:"Unlock Panel",adminGoogleUnlock:"Unlock with Admin Google Account",
 adminPassMismatch:"Passcodes do not match.",adminPassTooShort:"Passcode must be at least 6 characters.",
 adminTotalUsers:"Cloud Users",adminCloudUsage:"Storage Used",
 adminActiveShares:"Share Links",adminServicesStatus:"Server & AI Status",
 adminSiteControls:"Site Controls & Notices",adminNoticeToggle:"Show announcement banner on site",
 adminNoticePlaceholder:"e.g. Shop closes at 10 PM tonight...",
 adminToneInfo:"Info",adminToneSuccess:"Success",adminToneWarning:"Warning",
 adminMaintenanceToggle:"Enable maintenance banner",adminMaintenancePlaceholder:"Maintenance message (optional)",
 adminMaintenanceDefault:"Scheduled maintenance is currently in progress.",
 adminToggleCloud:"Enable Cloud Storage uploads",adminToggleAi:"Enable Jarvis AI",adminToggleOnline:"Enable Online Product Catalog",
 adminSupportPhone:"Support / Helpline Phone",adminSupportEmail:"Support Email",
 adminSaveSite:"Save Controls",adminSettingsSaved:"Site controls saved successfully.",
 adminBusinessOverview:"Business Snapshot & Backup",adminLowStock:"Low Stock Alerts (≤ 5 units)",
 adminNoLowStock:"All products have healthy stock.",adminExportBackup:"Download JSON Backup",adminExportZip:"Download Complete Project ZIP",
 adminChangePassTitle:"Change Admin Passcode",adminChangePassBtn:"Update",
 adminPassUpdated:"Admin passcode updated.",
 adminCloudModeration:"Cloud Storage & File Moderation",adminAllFiles:"Uploaded Files",
 adminShareLinks:"Active Share Links",adminAuditTitle:"Admin Activity Log",
 adminDeleteFileConfirm:"Permanently delete this file?",adminRevokeShareConfirm:"Revoke this share link?",
 adminRevokeBtn:"Revoke",adminNoShares:"No active share links.",adminNoLogs:"No activity logs yet.",
 adminOwnerCol:"Owner (UID)",adminSizeCol:"Size",adminActionCol:"Action",adminExpiryCol:"Expires",adminDetailsCol:"Details",
 adminActive:"Active",adminDisabled:"Disabled",adminCloudUsersCount:"Users",adminFilesLabel:"Files"
});
Object.assign(translations.bn,{
 authHelpTitle:"Gmail লগইন সহায়তা",retryLogin:"আবার লগইন",redirectLogin:"রিডাইরেক্ট লগইন",
 loggingIn:"লগইন হচ্ছে...",viewAuthFix:"সমাধান দেখুন",
 authErrDomain:"Gmail লগইনে সমস্যা হয়েছে। আবার চেষ্টা করুন, অথবা ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।",
 authErrPopupBlocked:"ব্রাউজার পপআপ ব্লক করেছে। পপআপ অনুমতি দিন অথবা নিচের 'রিডাইরেক্ট লগইন' ব্যবহার করুন (ইন-ফ্রেম প্রিভিউ হলে নতুন ট্যাবে ওপেন করুন)।",
 authErrClosed:"লগইন উইন্ডো সম্পন্ন হওয়ার আগেই বন্ধ হয়েছে। নিচের Google বাটন বা ইমেইল-পাসওয়ার্ড দিয়ে লগইন করুন।",
 authRedirectSilentFailed:"ব্রাউজার/অ্যাপ রিডাইরেক্ট সেশন সংরক্ষণ করতে পারেনি। নিচের Google বাটন অথবা ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।",
 useEmailPasswordBtn:"ইমেইল ও পাসওয়ার্ড ব্যবহার করুন",
 authErrProviderDisabled:"Gmail লগইন এখন চালু নেই। ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন, অথবা কিছুক্ষণ পর আবার চেষ্টা করুন।",
 authErrNetwork:"ইন্টারনেট সংযোগ বা ব্রাউজার কুকি ব্লকার পরীক্ষা করে আবার চেষ্টা করুন।",
 authErrNoKey:"Google লগইন প্রস্তুত করা যায়নি। ইন্টারনেট সংযোগ দেখে আবার Google বাটনে চাপ দিন, অথবা ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।",
 adminSignInGoogle:"অ্যাডমিন Gmail দিয়ে লগইন করুন",
 adminSwitchGoogle:"অন্য Gmail দিয়ে লগইন করুন",
 adminNeedGmailHint:"দ্রুত খুলতে আগে অ্যাডমিন Gmail দিয়ে লগইন করুন:",
 adminWrongGmailHint:"বর্তমানে লগইন আছে: {current}। অ্যাডমিন ইমেইল হলো: {expected}।",
 authModalTitle:"অ্যাকাউন্ট লগইন",
 authModalSubtitle:"আপনার ইমেইল বা মোবাইল নম্বর ও পাসওয়ার্ড দিয়ে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।",
 loginGoogleOption:"Google (Gmail) দিয়ে লগইন",
 orDivider:"অথবা",authTabLogin:"লগইন",authTabRegister:"নতুন অ্যাকাউন্ট",
 authIdentifierPlaceholder:"ইমেইল বা মোবাইল নম্বর",authPasswordPlaceholder:"আপনার পাসওয়ার্ড",
 authNamePlaceholder:"আপনার নাম / দোকানের নাম",authNewPasswordPlaceholder:"কমপক্ষে ৮ অক্ষর, অক্ষর + সংখ্যা",
 authLoginSubmit:"লগইন করুন",authRegisterSubmit:"অ্যাকাউন্ট তৈরি ও লগইন",
 authWorkspaceWelcome:"সফলভাবে লগইন হয়েছে",
 entryStep1Kicker:"স্বাগতম",
 entryLoginTitle:"লগইন করুন",
 entryLoginSubtitle:"একবার লগইন করলেই এই ডিভাইসে লগইন থাকবে। নতুন হলে “নতুন অ্যাকাউন্ট” চাপুন।",
 entryStep2Kicker:"ধাপ ২ / ৩ · দোকানের ধরন নির্বাচন",
 entryShopTitle:"আপনার দোকান কোন ধরনের?",
 entryShopSubtitle:"সঠিক ধরন নির্বাচন করুন — একবার বেছে নেওয়ার পরে আর পরিবর্তন করা যাবে না। পরের বার থেকে লগইন থাকলেই সরাসরি মেইন ড্যাশবোর্ডে ঢুকবে।",
 shopModeLabel:"দোকান:",
 shopStudioTitle:"স্টুডিও দোকান",
 shopGroceryTitle:"মুদির দোকান",
 shopStudioTag:"সকল ফিচার চালু · কোনোটি বাদ নয়",
 shopGroceryTag:"সহজ মুদি ওয়ার্কস্পেস · ১১টি মেনু",
 shopStudioDesc:"ড্যাশবোর্ড, পণ্য ও ইলেকট্রনিক্স ছাড়াও কম্পিউটার সার্ভিস, স্কুল-কলেজ, কার্ড/ফটো প্রিন্ট, বিকাশ-নগদ এজেন্ট, বাকি খাতা, ক্লাউড স্টোরেজ, AI Agent (Jarvis) ও সেটিং—সব অপশনই থাকবে।",
 shopGroceryDesc:"ওয়ার্কস্পেসে থাকবে: ড্যাশবোর্ড, পণ্য তালিকা, ইলেকট্রনিক্স পণ্য, বিকাশ এজেন্ট, নগদ এজেন্ট, বাকি খাতা, অনলাইন পণ্য, বারকোড দাম, পণ্যের ছবি, AI Agent (Jarvis) এবং সেটিং।",
 shopStudioBtn:"স্টুডিও দোকান চালু করুন →",
 shopGroceryBtn:"মুদির দোকান চালু করুন →",
 shopModeSettingsTitle:"দোকানের ধরন (স্থায়ীভাবে নির্বাচিত)",
 shopModeLockedHint:"একবার দোকানের ধরন নির্বাচন করা হয়ে গেলে তা স্থায়ীভাবে লক থাকে এবং আর পরিবর্তন করা যায় না।",
 shopModeCannotChange:"দোকানের ধরন একবার বেছে নেওয়ার পরে আর পরিবর্তন করা যাবে না।",
 shopChoiceConfirmStudio:"আপনি 'স্টুডিও দোকান' নির্বাচন করতে যাচ্ছেন। একবার বেছে নেওয়ার পরে আর পরিবর্তন করা যাবে না। নিশ্চিত করবেন?",
 shopChoiceConfirmGrocery:"আপনি 'মুদির দোকান' নির্বাচন করতে যাচ্ছেন। একবার বেছে নেওয়ার পরে আর পরিবর্তন করা যাবে না। নিশ্চিত করবেন?",
 shopStudioOnlyBlocked:"এই অপশনটি শুধুমাত্র স্টুডিও দোকানের জন্য। আপনার অ্যাকাউন্টটি মুদির দোকান হিসেবে নির্ধারিত রয়েছে।",
 adminGmailOnlyBlocked:"অ্যাডমিন প্যানেল শুধুমাত্র অনুমোদিত অ্যাডমিন Gmail দিয়ে লগইন করলে দেখা যাবে।",
 shopModeSwitchedStudio:"স্টুডিও দোকান স্থায়ীভাবে নির্বাচিত হয়েছে — সব অপশন সক্রিয়।",
 shopModeSwitchedGrocery:"মুদির দোকান স্থায়ীভাবে নির্বাচিত হয়েছে।",
 authEmailLabel:"ইমেইল ঠিকানা",authPasswordLabel:"পাসওয়ার্ড",authNameLabel:"আপনার নাম / দোকানের নাম",authNewPasswordLabel:"নতুন পাসওয়ার্ড",authRegisteredEmailLabel:"নিবন্ধিত ইমেইল",authRecoveryCodeLabel:"রিকভারি কোড",authTermsHint:"অ্যাকাউন্ট খুললে শর্তাবলি ও প্রাইভেসি পলিসি প্রযোজ্য হবে।",entryCustomerDivider:"কাস্টমারদের জন্য",entryCustomerPageBtn:"দোকানের কাস্টমার পেজ দেখুন",authEmailPlaceholder:"জিমেইল / ইমেইল ঠিকানা",
 authRegEmailPlaceholder:"আপনার Gmail / ইমেইল (যেমন: name@gmail.com)",
 authAliasBindHint:"ইমেইল দিয়ে অ্যাকাউন্ট খুললে সেটিংস থেকে ইমেইল যাচাই করতে হবে; যাচাই না হওয়া পর্যন্ত ইমেইলটি নিশ্চিত ধরা হবে না। Google দিয়ে লগইন করলে Google-এর যাচাই করা ইমেইল ব্যবহৃত হবে।",
 authValidEmailRequired:"সঠিক Gmail বা ইমেইল ঠিকানা লিখুন (যেমন: name@gmail.com)।",
 authForgotPass:"পাসওয়ার্ড ভুলে গেছেন?",
 authMfaPrompt:"২-ধাপের নিরাপত্তা (MFA): Authenticator অ্যাপ থেকে ৬ সংখ্যার কোড লিখুন।",
 authMfaPlaceholder:"৬ সংখ্যার কোড (যেমন: 123456)",
 authMfaSubmit:"কোড যাচাই ও লগইন",
 authRecoveryDesc:"আপনার অ্যাকাউন্ট রিকভার করতে ইমেইল দিন অথবা আগে Google দিয়ে খুলে থাকলে সরাসরি 'Google (Gmail) দিয়ে লগইন' ব্যবহার করুন।",
 authRecoverySendBtn:"রিকভারি কোড তৈরি করুন",
 authRecoveryCodePh:"রিকভারি কোড",
 authRecoveryResetBtn:"পাসওয়ার্ড পরিবর্তন ও লগইন",
 authBackToLogin:"← লগইন ফর্মে ফিরুন",
 authResetSuccess:"পাসওয়ার্ড সফলভাবে পরিবর্তন ও লগইন হয়েছে।",
 secTitle:"অ্যাকাউন্ট নিরাপত্তা ও ১-টু-১ Gmail বাইন্ডিং",
 secAliasEmailLabel:"যুক্ত ইমেইল অ্যালিয়াস",
 secAliasUidLabel:"একক অ্যাকাউন্ট ID",
 secAliasStatusLabel:"মালিকানা যাচাই",
 secAliasProvidersLabel:"লগইন মাধ্যম",
 secPasswordPh:"লগইন পাসওয়ার্ড সেট / পরিবর্তন (কমপক্ষে ৬ অক্ষর)",
 secSavePasswordBtn:"পাসওয়ার্ড সেভ করুন",
 secMfaTitle:"২-ধাপের MFA নিরাপত্তা (Authenticator TOTP)",
 secMfaEnableBtn:"MFA চালু করুন",
 secMfaDisableBtn:"MFA বন্ধ করুন",
 secMfaSetupHint:"নিচের Secret Key টি আপনার Google Authenticator বা Authy অ্যাপে যোগ করুন, তারপর ৬ সংখ্যার কোড দিয়ে চালু করুন:",
 secMfaConfirmBtn:"নিশ্চিত করুন",
 secMfaOn:"সক্রিয় (সুরক্ষিত)",
 secMfaOff:"বন্ধ আছে",
 secPasswordSaved:"লগইন পাসওয়ার্ড সফলভাবে যুক্ত/আপডেট হয়েছে।",
 secVerifiedBadge:"ভেরিফায়েড Gmail",
 secUnverifiedBadge:"পাসওয়ার্ড অ্যালিয়াস (Google লগইন করে ভেরিফাই করুন)",
 adminAliasesTitle:"১-টু-১ ইমেইল অ্যালিয়াস অডিট (Identity Audit)",
 adminAliasReconcileBtn:"অডিট ও সিঙ্ক করুন",
 adminAliasTotal:"মোট অ্যালিয়াস",
 adminAliasVerified:"ভেরিফায়েড Gmail",
 adminAliasMfa:"MFA সক্রিয়",
 adminAliasFlags:"ফ্ল্যাগ / ডুপ্লিকেট",
 adminAliasNoFlags:"কোনো ডুপ্লিকেট বা অসামঞ্জস্য পাওয়া যায়নি। সব ১-টু-১ অ্যালিয়াস সঠিক আছে।",
 adminAliasEmailCol:"ইমেইল অ্যালিয়াস",
 adminAliasUidCol:"মূল UID",
 adminAliasProvidersCol:"মাধ্যম",
 adminAliasShopCol:"দোকান",
 adminAliasStatusCol:"স্ট্যাটাস"
});
Object.assign(translations.en,{
 authHelpTitle:"Gmail Sign-In Help",retryLogin:"Retry Sign-In",redirectLogin:"Redirect Sign-In",
 entryStep1Kicker:"Welcome",
 entryLoginTitle:"Sign in",
 entryLoginSubtitle:"Sign in once and this device stays signed in. New here? Tap “New account”.",
 entryStep2Kicker:"Step 2 / 3 · Choose Shop Type",
 entryShopTitle:"Which shop type are you running?",
 entryShopSubtitle:"Choose carefully — once selected, it cannot be changed later. Future visits open straight to your dashboard.",
 shopModeLabel:"Shop:",
 shopStudioTitle:"Studio Shop",
 shopGroceryTitle:"Grocery Store",
 shopStudioTag:"All options enabled · Nothing excluded",
 shopGroceryTag:"Focused grocery workspace · 11 menus",
 shopStudioDesc:"Full access: Dashboard, Products, Electronics, Computer Service, School/College, Card/Photo Print, bKash & Nagad Agent, Due Ledger, Online Products, Barcode, Photos, Cloud Storage, AI Agent (Jarvis), and Settings.",
 shopGroceryDesc:"Focused menus: Dashboard, Products, Electronics, bKash Agent, Nagad Agent, Due Ledger, Online Products, Barcode Price, Product Photos, AI Agent (Jarvis), and Settings.",
 shopStudioBtn:"Open Studio Shop →",
 shopGroceryBtn:"Open Grocery Store →",
 shopModeSettingsTitle:"Shop Mode (Permanently Locked)",
 shopModeLockedHint:"Once a shop branch is chosen, it is permanently locked to your account and cannot be changed.",
 shopModeCannotChange:"Shop type cannot be changed once selected.",
 shopChoiceConfirmStudio:"You are about to select 'Studio Shop'. Once chosen, it cannot be changed later. Confirm?",
 shopChoiceConfirmGrocery:"You are about to select 'Grocery Store'. Once chosen, it cannot be changed later. Confirm?",
 shopStudioOnlyBlocked:"This feature is only enabled for Studio Shop accounts.",
 adminGmailOnlyBlocked:"Admin Panel is only visible when signed in with the authorized Admin Gmail account.",
 shopModeSwitchedStudio:"Studio Shop permanently selected — all options enabled.",
 shopModeSwitchedGrocery:"Grocery Store permanently selected.",
 loggingIn:"Signing in...",viewAuthFix:"View Fix",
 authErrDomain:"Gmail sign-in ran into a problem. Please try again, or sign in with email and password.",
 authErrPopupBlocked:"Your browser blocked the sign-in popup. Allow popups or use Redirect Sign-In (if inside a preview frame, open the app in a new tab).",
 authErrClosed:"The sign-in popup closed before completing. Use the Google button below or sign in with Email & Password.",
 authRedirectSilentFailed:"Your browser or PWA blocked the redirect session. Use the Google button below or Email & Password.",
 useEmailPasswordBtn:"Use Email & Password",
 authErrProviderDisabled:"Gmail sign-in is not available right now. Sign in with email and password, or try again later.",
 authErrNetwork:"Check your internet connection or third-party cookie/adblock settings and try again.",
 authErrNoKey:"Google sign-in could not be prepared. Check your internet connection and tap the Google button again, or sign in with Email & Password.",
 adminSignInGoogle:"Sign in with Admin Gmail",
 adminSwitchGoogle:"Switch to Admin Gmail",
 adminNeedGmailHint:"Sign in with your Admin Gmail to unlock quickly:",
 adminWrongGmailHint:"Currently signed in as {current}. Configured admin email is {expected}.",
 authModalTitle:"Account Sign In",
 authModalSubtitle:"Sign in with your email or mobile number and password, or create a new account.",
 loginGoogleOption:"Sign in with Google (Gmail)",
 orDivider:"or",authTabLogin:"Sign In",authTabRegister:"Create Account",
 authIdentifierPlaceholder:"Email or mobile number",authPasswordPlaceholder:"Your password",
 authNamePlaceholder:"Your name / shop name",authNewPasswordPlaceholder:"At least 8 characters, letter + number",
 authLoginSubmit:"Sign In",authRegisterSubmit:"Create Account & Sign In",
 authWorkspaceWelcome:"Signed in successfully",
 authEmailLabel:"Email address",authPasswordLabel:"Password",authNameLabel:"Your name / shop name",authNewPasswordLabel:"New password",authRegisteredEmailLabel:"Registered email",authRecoveryCodeLabel:"Recovery code",authTermsHint:"Creating an account means the Terms and Privacy Policy apply.",entryCustomerDivider:"For customers",entryCustomerPageBtn:"View the shop customer page",authEmailPlaceholder:"Gmail / Email address",
 authRegEmailPlaceholder:"Your Gmail / Email (e.g. name@gmail.com)",
 authAliasBindHint:"Email sign-up requires email verification in Settings; until verified, the address is not treated as confirmed. Google sign-in uses Google-verified email.",
 authValidEmailRequired:"Please enter a valid Gmail or email address (e.g. name@gmail.com).",
 authForgotPass:"Forgot password?",
 authMfaPrompt:"2-Step Verification (MFA): Enter the 6-digit code from your Authenticator app.",
 authMfaPlaceholder:"6-digit code (e.g. 123456)",
 authMfaSubmit:"Verify & Sign In",
 authRecoveryDesc:"Enter your registered email to start recovery, or use 'Sign in with Google (Gmail)' if you signed up via Google.",
 authRecoverySendBtn:"Request Recovery Code",
 authRecoveryCodePh:"Recovery code",
 authRecoveryResetBtn:"Reset Password & Sign In",
 authBackToLogin:"← Back to Sign In",
 authResetSuccess:"Password updated and signed in.",
 secTitle:"Account Security & 1-to-1 Gmail Binding",
 secAliasEmailLabel:"Bound Email Alias",
 secAliasUidLabel:"Canonical Account ID",
 secAliasStatusLabel:"Ownership Status",
 secAliasProvidersLabel:"Sign-In Methods",
 secPasswordPh:"Set / change login password (min 6 chars)",
 secSavePasswordBtn:"Save Password",
 secMfaTitle:"2-Step MFA Protection (Authenticator TOTP)",
 secMfaEnableBtn:"Enable MFA",
 secMfaDisableBtn:"Disable MFA",
 secMfaSetupHint:"Add this Secret Key in Google Authenticator or Authy, then enter a 6-digit code to enable:",
 secMfaConfirmBtn:"Confirm & Enable",
 secMfaOn:"Enabled (Protected)",
 secMfaOff:"Not enabled",
 secPasswordSaved:"Login password saved on your bound email alias.",
 secVerifiedBadge:"Verified Gmail",
 secUnverifiedBadge:"Password Alias (Sign in with Google to verify)",
 adminAliasesTitle:"1-to-1 Email Alias Audit (Identity Registry)",
 adminAliasReconcileBtn:"Audit & Reconcile",
 adminAliasTotal:"Total Aliases",
 adminAliasVerified:"Verified Gmail",
 adminAliasMfa:"MFA Enabled",
 adminAliasFlags:"Flags / Duplicates",
 adminAliasNoFlags:"No duplicate aliases or UID mismatches found. 1-to-1 invariant is healthy.",
 adminAliasEmailCol:"Email Alias",
 adminAliasUidCol:"Primary UID",
 adminAliasProvidersCol:"Providers",
 adminAliasShopCol:"Shop",
 adminAliasStatusCol:"Status"
});
Object.assign(translations.bn,{
 bkashAllHeading:"বিকাশ সব লেনদেন",nagadAllHeading:"নগদ সব লেনদেন",
 walletTotalLabel:"মোট লেনদেন",walletCashIn:"ক্যাশ ইন (Cash In)",walletCashOut:"ক্যাশ আউট (Cash Out)",
 walletPayment:"পেমেন্ট / বিক্রি",walletSendMoney:"টাকা পাঠানো (Send Money)",
 walletSearchPlaceholder:"নাম, নম্বর বা নোট খুঁজুন...",
 walletFilterAllTypes:"সব ধরন",walletPeriodAll:"সব সময়",walletPeriodToday:"আজ",walletPeriodMonth:"এই মাস",
 walletSourceLabel:"উৎস",walletSrcAgent:"এজেন্ট এন্ট্রি",walletSrcSale:"পণ্য বিক্রি",
 walletSrcComputer:"কম্পিউটার সার্ভিস",walletSrcPrint:"কার্ড / প্রিন্ট",walletSrcDue:"বাকি আদায়",
 walletLinkedTag:"অটো-হিসাব",walletShowingCount:"মোট লেনদেন: {count}টি · মোট পরিমাণ: ৳{amount}",
 walletCountUnit:"টি"
});
Object.assign(translations.en,{
 bkashAllHeading:"All bKash Transactions",nagadAllHeading:"All Nagad Transactions",
 walletTotalLabel:"Total Transactions",walletCashIn:"Cash In",walletCashOut:"Cash Out",
 walletPayment:"Payment / Sales",walletSendMoney:"Send Money",
 walletSearchPlaceholder:"Search name, phone or note...",
 walletFilterAllTypes:"All Types",walletPeriodAll:"All Time",walletPeriodToday:"Today",walletPeriodMonth:"This Month",
 walletSourceLabel:"Source",walletSrcAgent:"Agent Entry",walletSrcSale:"Product Sale",
 walletSrcComputer:"Computer Service",walletSrcPrint:"Card / Print",walletSrcDue:"Due Settled",
 walletLinkedTag:"Auto-linked",walletShowingCount:"Showing {count} transactions · Total: ৳{amount}",
 walletCountUnit:"tx"
});
Object.assign(translations.bn,{
 walletAutoHisabTitle:"অটোমেটিক বিকাশ হিসাব",walletNagadAutoHisabTitle:"অটোমেটিক নগদ হিসাব",
 walletOpeningLabel:"শুরুর ব্যালেন্স (৳)",walletCommRateLabel:"কমিশন (প্রতি ৳১০০০-এ)",
 walletBalanceLoad:"ব্যালেন্স অ্যাড / লোড",walletBillPay:"বিল পরিশোধ (Bill Pay)",walletExportCsv:"CSV ডাউনলোড",
 walletSrcSchool:"স্কুল / কলেজ ফি",walletSrcDocument:"Word ডকুমেন্ট প্রিন্ট",
 walletCurrentBalance:"বর্তমান ওয়ালেট ব্যালেন্স",walletMoneyIn:"মোট জমা (+) ও খরচ (-)",
 walletNetCash:"হাতে নগদ হিসাব (Cash Box)",walletAutoCommission:"অটো কমিশন ও আজ/মাস",
 walletTodaySummary:"আজকের জমা",walletMonthSummary:"এই মাস",
 walletFlowCol:"জমা / খরচ",walletBalanceCol:"ব্যালেন্স",
 walletDashBalance:"অটো ব্যালেন্স",walletHisabSaved:"হিসাব ও কমিশন সেটিং সেভ হয়েছে।",
 walletOpeningPrefix:"শুরুর",walletCommissionWord:"কমিশন",
 walletVerifyTitle:"এজেন্ট নম্বর ভেরিফিকেশন ও অটো-সিঙ্ক",
 walletBkashAutoHint:"ভেরিফাই করা বিকাশ নম্বরের ফোনে আসা ক্যাশ ইন, ক্যাশ আউট, পেমেন্ট, টাকা পাঠানো ও বিল পরিশোধ SMS অটো-ইমপোর্ট বা Webhook দিয়ে সরাসরি এই হিসাবে যোগ হবে। (অফিসিয়াল bKash API ছাড়া শুধু নম্বর দিয়ে সরাসরি SIM ব্যালেন্স টানা যায় না।)",
 walletNagadAutoHint:"ভেরিফাই করা নগদ নম্বরের ফোনে আসা ক্যাশ ইন, ক্যাশ আউট, পেমেন্ট, টাকা পাঠানো ও বিল পরিশোধ SMS অটো-ইমপোর্ট বা Webhook দিয়ে সরাসরি এই হিসাবে যোগ হবে। (অফিসিয়াল Nagad API ছাড়া শুধু নম্বর দিয়ে সরাসরি SIM ব্যালেন্স টানা যায় না।)",
 walletAgentPhonePh:"এজেন্ট/ব্যক্তিগত বিকাশ নম্বর (01XXXXXXXXX)",
 walletAgentNagadPhonePh:"এজেন্ট/ব্যক্তিগত নগদ নম্বর (01XXXXXXXXX)",
 walletSaveNumberBtn:"নম্বর সেভ",walletSendOtpBtn:"OTP ভেরিফাই করুন",
 walletOtpPh:"৬ ডিজিটের OTP কোড লিখুন",walletVerifyOtpBtn:"OTP যাচাই করুন",
 walletSmsImportLabel:"বিকাশ SMS পেস্ট করে অটো যোগ (ক্যাশ ইন/আউট, পেমেন্ট, টাকা পাঠানো ও বিল পরিশোধ)",
 walletNagadSmsImportLabel:"নগদ SMS পেস্ট করে অটো যোগ (ক্যাশ ইন/আউট, পেমেন্ট, টাকা পাঠানো ও বিল পরিশোধ)",
 walletBkashSmsPh:"বিকাশ থেকে আসা ১ বা একাধিক SMS এখানে পেস্ট করুন...",
 walletNagadSmsPh:"নগদ থেকে আসা ১ বা একাধিক SMS এখানে পেস্ট করুন...",
 walletImportSmsBtn:"SMS থেকে অটো যোগ করুন",
 walletWebhookTitle:"অটো SMS ফরওয়ার্ডার (Android App Webhook)",
 walletWebhookHint:"আপনার ভেরিফাই করা নম্বর যে অ্যান্ড্রয়েড ফোনে আছে, সেখানে SMS Forwarder অ্যাপে নিচের Webhook URL বসালে প্রতিটা বিকাশ SMS আসা মাত্র এখানে অটো যোগ হবে।",
 walletWebhookNagadHint:"আপনার ভেরিফাই করা নম্বর যে অ্যান্ড্রয়েড ফোনে আছে, সেখানে SMS Forwarder অ্যাপে নিচের Webhook URL বসালে প্রতিটা নগদ SMS আসা মাত্র এখানে অটো যোগ হবে।",
 walletCopyLink:"কপি",walletSyncNow:"সিঙ্ক করুন",
 walletAutoPasteOn:"অটো-ইমপোর্ট চালু",walletClipboardAuto:"ক্লিপবোর্ড অটো-যোগ",
 walletGuideSummary:"অ্যান্ড্রয়েড সেটআপ গাইড (SMS Forwarder / MacroDroid)"
});
Object.assign(translations.en,{
 walletAutoHisabTitle:"Automatic bKash Accounting",walletNagadAutoHisabTitle:"Automatic Nagad Accounting",
 walletOpeningLabel:"Opening Balance (৳)",walletCommRateLabel:"Commission (per ৳1,000)",
 walletBalanceLoad:"Balance Load / Float",walletBillPay:"Bill Pay",walletExportCsv:"Export CSV",
 walletSrcSchool:"School / College Fee",walletSrcDocument:"Word Doc Print",
 walletCurrentBalance:"Current Wallet Balance",walletMoneyIn:"Total In (+) & Out (-)",
 walletNetCash:"Net Cash Box Impact",walletAutoCommission:"Auto Commission & Period",
 walletTodaySummary:"Today In",walletMonthSummary:"This Month",
 walletFlowCol:"In / Out",walletBalanceCol:"Balance",
 walletDashBalance:"অটো ব্যালেন্স",walletHisabSaved:"Accounting & commission settings saved.",
 walletOpeningPrefix:"Opening",walletCommissionWord:"Commission",
 walletVerifyTitle:"Agent Number Verification & Auto-Sync",
 walletBkashAutoHint:"Cash In, Cash Out, Payment, Send Money & Bill Pay SMS received on your verified bKash phone can be auto-imported via SMS paste or Android Webhook. (Direct live SIM pull requires official bKash Partner API.)",
 walletNagadAutoHint:"Cash In, Cash Out, Payment, Send Money & Bill Pay SMS received on your verified Nagad phone can be auto-imported via SMS paste or Android Webhook. (Direct live SIM pull requires official Nagad Partner API.)",
 walletAgentPhonePh:"Agent / Personal bKash number (01XXXXXXXXX)",
 walletAgentNagadPhonePh:"Agent / Personal Nagad number (01XXXXXXXXX)",
 walletSaveNumberBtn:"Save Number",walletSendOtpBtn:"Verify via OTP",
 walletOtpPh:"Enter 6-digit OTP code",walletVerifyOtpBtn:"Confirm OTP",
 walletSmsImportLabel:"Auto-Add from bKash SMS (Cash In / Out / Payment / Send Money / Bill Pay)",
 walletNagadSmsImportLabel:"Auto-Add from Nagad SMS (Cash In / Out / Payment / Send Money / Bill Pay)",
 walletBkashSmsPh:"Paste bKash SMS or shorthand (e.g., ci 017XXXXXXXX 1000)...",
 walletNagadSmsPh:"Paste Nagad SMS or shorthand (e.g., ci 017XXXXXXXX 1000)...",
 walletImportSmsBtn:"Auto-Import from SMS",
 walletWebhookTitle:"Auto SMS Forwarder (Android App Webhook)",
 walletWebhookHint:"Point an Android SMS Forwarder app on your verified bKash phone to this Webhook URL so every incoming SMS is parsed and added automatically.",
 walletWebhookNagadHint:"Point an Android SMS Forwarder app on your verified Nagad phone to this Webhook URL so every incoming SMS is parsed and added automatically.",
 walletCopyLink:"Copy",walletSyncNow:"Sync Now",
 walletAutoPasteOn:"Auto-Add On",walletClipboardAuto:"Clipboard Auto-Add",
 walletGuideSummary:"Android Setup Guide (SMS Forwarder / MacroDroid)"
});
Object.assign(translations.bn,{
 adminSubSettingsTitle:"সাবস্ক্রিপশন ও পেমেন্ট সেটিং (৭ দিন ফ্রি + ৳২০০/মাস বা ৳২,০০০/বছর)",
 adminSubToggle:"৭ দিন ফ্রি ট্রায়াল ও মাসিক পেমেন্ট লক চালু",
 adminSubTrialDaysLabel:"ফ্রি ট্রায়াল (দিন)",
 adminSubPriceLabel:"মাসিক ফি (৳)",adminSubYearlyPriceLabel:"বার্ষিক ফি (৳, ২ মাস ফ্রি)",
 adminSubBkashPlaceholder:"পেমেন্ট গ্রহণের বিকাশ নম্বর (01XXXXXXXXX)",
 adminSubNagadPlaceholder:"পেমেন্ট গ্রহণের নগদ নম্বর (01XXXXXXXXX)",
 adminSubDashboardTitle:"সাবস্ক্রিপশন ও বিকাশ পেমেন্টসমূহ",
 adminSubRevenue:"মোট আয়",
 adminSubPaidUsers:"সক্রিয় পেইড",
 adminSubTrialUsers:"ফ্রি ট্রায়াল",
 adminSubExpiredUsers:"মেয়াদ শেষ",
 adminSubPaymentsHeading:"বিকাশ পেমেন্ট অনুরোধ (অনুমোদন বাকি আগে)",
 adminSubAccountsHeading:"সকল ইউজার সাবস্ক্রিপশন",
 subModalTitle:"সাবস্ক্রিপশন ও পেমেন্ট",
 subPlanHeadline:"৭ দিন ফ্রি ট্রায়াল · মাসে ৳২০০ অথবা বছরে ৳২,০০০ (২ মাস ফ্রি)",
 subPayInstruction:"উপরের বিকাশ নম্বরে Send Money করুন, তারপর আপনার বিকাশ নম্বর ও TrxID জমা দিন। অ্যাডমিন যাচাই করে অনুমোদন দিলে বেছে নেওয়া প্যাকেজের মেয়াদে প্রিমিয়াম চালু হবে।",
 subSelectWeeks:"প্যাকেজ মেয়াদ",
 subSenderPlaceholder:"আপনার বিকাশ নম্বর (01XXXXXXXXX)",
 subTrxPlaceholder:"Transaction ID (TrxID যেমন: BKA9X7Y2K1)",
 subPaySubmitBtn:"পেমেন্ট জমা দিন (অনুমোদনের জন্য)",
 subHistoryTitle:"আমার পেমেন্ট হিস্ট্রি",
 subPillGuest:"৭ দিন ফ্রি ট্রায়াল",
 subPillTrial:"ফ্রি: {days} দিন বাকি",
 subPillPaid:"সক্রিয়: {days} দিন বাকি",
 subPillExpired:"মেয়াদ শেষ — পেমেন্ট করুন",
 subPillAdmin:"অ্যাডমিন আনলিমিটেড",
 subPillFree:"৭ দিন ফ্রি",
 subStatusGuest:"লগইন করলে আপনার {trialDays} দিনের ফ্রি ট্রায়াল শুরু হবে। তারপর মাসে ৳{price} অথবা বছরে ৳{yearlyPrice} (২ মাস ফ্রি)।",
 subStatusTrial:"আপনার ফ্রি ট্রায়াল চলছে — আর {days} দিন বাকি (শেষ: {date})।",
 subStatusPaid:"আপনার পেইড সাবস্ক্রিপশন সক্রিয় — আর {days} দিন বাকি (মেয়াদ: {date})।",
 subStatusExpired:"মেয়াদ শেষ হয়েছে। আপনার ডেটা নিরাপদ আছে — বিকাশে ৳{price} পেমেন্ট করে TrxID জমা দিন, অনুমোদন পেলেই আবার চালু হবে।",
 subStatusAdmin:"অ্যাডমিন অ্যাকাউন্ট — কোনো পেমেন্ট বা মেয়াদ লক প্রযোজ্য নয়।",
 subStatusFree:"৭ দিন ফ্রি ট্রায়াল, তারপর মাসে ৳২০০ অথবা বছরে ৳২,০০০ (২ মাস ফ্রি)।",
 subReceiverMissing:"অ্যাডমিন এখনো {method} নম্বর সেট করেননি। অ্যাডমিন প্যানেল থেকে নম্বর যোগ করুন অথবা সরাসরি TrxID দিন।",
 subReceiverPrefix:"{method} ({type}) নম্বর:",
 subPaySuccess:"পেমেন্ট জমা হয়েছে! অ্যাডমিন অনুমোদন দিলে প্রিমিয়াম চালু হবে।",
 subLockedNotice:"মেয়াদ শেষ — ডেটা নিরাপদ আছে। বিকাশে পেমেন্ট করে TrxID জমা দিন।",
 subWeekOption:"{weeks} মাস ({days} দিন) — ৳{amount}",subYearlyOption:"বার্ষিক — ১২ মাস (৩৬০ দিন) — ৳{amount} (২ মাস ফ্রি)",
 subCopied:"নম্বর কপি হয়েছে",
 subColUser:"ইউজার",
 subColStatus:"অবস্থা",
 subColExpires:"মেয়াদ শেষ",
 subColMethod:"মেথড",
 subColPhone:"প্রেরক নম্বর",
 subColAmount:"টাকা",
 subGrantBtn:"+৩০ দিন দিন",
 subRevokeBtn:"বাতিল করুন",
 subRevokeConfirm:"এই পেমেন্টটি বাতিল (Revoke) করলে ইউজারের মেয়াদ কমে যাবে। নিশ্চিত?",
 subGrantDone:"ইউজারের মেয়াদ +৩০ দিন বাড়ানো হয়েছে।",
 subRevokedDone:"পেমেন্ট বাতিল করা হয়েছে এবং মেয়াদ আপডেট হয়েছে।",
 subBadgePaid:"পেইড",
 subBadgeTrial:"ট্রায়াল",
 subBadgeExpired:"মেয়াদ শেষ",
 subBadgeRevoked:"বাতিল",subBadgePending:"অনুমোদন বাকি",subBadgeApproved:"অনুমোদিত",subBadgeRejected:"প্রত্যাখ্যাত",subApproveBtn:"অনুমোদন দিন",subRejectBtn:"প্রত্যাখ্যান",subRenewalDue:"মেয়াদ শেষ হতে {days} দিন বাকি — বিকাশে ৳{price} দিয়ে নবায়ন করুন।",subPendingNote:"আপনার পেমেন্ট অনুমোদনের অপেক্ষায় আছে।"
});
Object.assign(translations.en,{
 adminSubSettingsTitle:"Subscription & Payment Settings (7 Days Free + ৳200/month or ৳2,000/year)",
 adminSubToggle:"Enable 7-day free trial & monthly payment lock",
 adminSubTrialDaysLabel:"Free Trial (Days)",
 adminSubPriceLabel:"Monthly Fee (৳)",adminSubYearlyPriceLabel:"Yearly Fee (৳, 2 months free)",
 adminSubBkashPlaceholder:"Receiving bKash Number (01XXXXXXXXX)",
 adminSubNagadPlaceholder:"Receiving Nagad Number (01XXXXXXXXX)",
 adminSubDashboardTitle:"Subscriptions & bKash Payments",
 adminSubRevenue:"Total Revenue",
 adminSubPaidUsers:"Active Paid",
 adminSubTrialUsers:"Free Trial",
 adminSubExpiredUsers:"Expired",
 adminSubPaymentsHeading:"bKash Payment Requests (pending first)",
 adminSubAccountsHeading:"All User Subscriptions",
 subModalTitle:"Subscription & Payment",
 subPlanHeadline:"7 Days Free Trial · ৳200/month or ৳2,000/year (2 months free)",
 subPayInstruction:"Send Money to the bKash number above, then submit your sender number & TrxID. Admin approval activates premium for the selected package duration.",
 subSelectWeeks:"Package Duration",
 subSenderPlaceholder:"Your bKash Number (01XXXXXXXXX)",
 subTrxPlaceholder:"Transaction ID (e.g. BKA9X7Y2K1)",
 subPaySubmitBtn:"Submit Payment for Approval",
 subHistoryTitle:"My Payment History",
 subPillGuest:"7 Days Free Trial",
 subPillTrial:"Trial: {days}d left",
 subPillPaid:"Active: {days}d left",
 subPillExpired:"Expired — Pay ৳200",
 subPillAdmin:"Admin Unlimited",
 subPillFree:"7-day trial",
 subStatusGuest:"Sign in to start your {trialDays}-day free trial, then ৳{price}/month or ৳{yearlyPrice}/year (2 months free).",
 subStatusTrial:"Your free trial is active — {days} day(s) left (ends {date}).",
 subStatusPaid:"Your monthly subscription is active — {days} day(s) left (until {date}).",
 subStatusExpired:"Your plan has expired. Your data is safe — pay ৳{price} via bKash and submit the TrxID; approval reactivates access.",
 subStatusAdmin:"Admin account — never locked.",
 subStatusFree:"7-day free trial, then ৳200/month or ৳2,000/year (2 months free).",
 subReceiverMissing:"Receiving {method} number is not configured yet in Admin Panel.",
 subReceiverPrefix:"{method} ({type}) Number:",
 subPaySuccess:"Payment submitted! Premium activates after admin approval.",
 subLockedNotice:"Plan expired — your data is safe. Pay via bKash and submit the TrxID.",
 subWeekOption:"{weeks} Month(s) ({days} Days) — ৳{amount}",subYearlyOption:"Yearly — 12 months (360 days) — ৳{amount} (2 months free)",
 subCopied:"Number copied",
 subColUser:"User",
 subColStatus:"Status",
 subColExpires:"Expires",
 subColMethod:"Method",
 subColPhone:"Sender Phone",
 subColAmount:"Amount",
 subGrantBtn:"+30 Days",
 subRevokeBtn:"Revoke",
 subRevokeConfirm:"Revoke this payment and deduct its days from the user?",
 subGrantDone:"Granted +30 days to the user.",
 subRevokedDone:"Payment revoked and access updated.",
 subBadgePaid:"Paid",
 subBadgeTrial:"Trial",
 subBadgeExpired:"Expired",
 subBadgeRevoked:"Revoked",subBadgePending:"Pending approval",subBadgeApproved:"Approved",subBadgeRejected:"Rejected",subApproveBtn:"Approve",subRejectBtn:"Reject",subRenewalDue:"Only {days} day(s) left — renew via bKash ৳{price}.",subPendingNote:"Your payment is waiting for admin approval."
});
Object.assign(translations.bn,{
 authPasskeyLoginBtn:"Passkey / বায়োমেট্রিক দিয়ে লগইন",
 authPasskeyMissing:"আপনার ব্রাউজার Passkey / WebAuthn সমর্থন করে না।",
 authPasskeySuccess:"Passkey দিয়ে সফলভাবে লগইন হয়েছে।",
 cloudTrashBtn:"রিসাইকেল বিন / রিকভারি",
 cloudTrashHint:"মুছে ফেলা ফাইল ৩০ দিন পর্যন্ত নিরাপদে রিসাইকেল বিনে সংরক্ষিত থাকে। চাইলে এখান থেকে রিকভার বা স্থায়ীভাবে মুছতে পারবেন।",
 cloudRestoreBtn:"রিকভার করুন",
 cloudPurgeBtn:"স্থায়ীভাবে মুছুন",
 cloudRestoredDone:"ফাইলটি সফলভাবে রিকভার হয়েছে।",
 cloudTrashEmpty:"রিসাইকেল বিনে কোনো ফাইল নেই।",
 cloudPurgeConfirm:"ফাইলটি চিরতরে মুছে ফেলবেন? আর ফেরানো যাবে না!",
 secEmailVerifyTitle:"ইমেইল ভেরিফিকেশন (৬ সংখ্যার কোড)",
 secEmailVerifyHint:"আপনার অ্যাকাউন্ট সম্পূর্ণ নিরাপদ রাখতে ইমেইল ঠিকানাটি ভেরিফাই করুন।",
 secEmailSendCodeBtn:"ভেরিফিকেশন কোড পাঠান",
 secEmailVerifyBtn:"ইমেইল ভেরিফাই করুন",
 secEmailVerifiedDone:"ইমেইল ঠিকানা সফলভাবে ভেরিফাই হয়েছে।",
 secPasskeysTitle:"Passkey / বায়োমেট্রিক লগইন (WebAuthn)",
 secPasskeysDesc:"পাসওয়ার্ড ছাড়াই আপনার ডিভাইসের ফিঙ্গারপ্রিন্ট বা Face ID দিয়ে নিরাপদে লগইন করুন।",
 secPasskeyAddBtn:"নতুন Passkey যোগ করুন",
 secPasskeyEmpty:"এখনো কোনো Passkey যোগ করা হয়নি।",
 secPasskeyAdded:"নতুন Passkey সফলভাবে নিবন্ধিত হয়েছে।",
 secPasskeyRemoved:"Passkey মুছে ফেলা হয়েছে।",
 secActivityTitle:"লগইন অ্যাক্টিভিটি ও সিকিউরিটি অ্যালার্ট",
 secActivityEmpty:"সাম্প্রতিক কোনো নিরাপত্তা ইভেন্ট নেই।",
 secFailedAlertsBadge:"{count}টি সতর্কতা",
 adminToggleRequireMfa:"অ্যাডমিন প্যানেল MFA / পাসকোড বাধ্যতামূলক",
 adminTrashedFiles:"রিসাইকেল বিন / ফাইল রিকভারি (৩০ দিন)",
 adminRestoreBtn:"রিকভার",
 adminPurgeBtn:"চিরতরে মুছুন",
 adminSecMonitorTitle:"সিকিউরিটি মনিটরিং, থ্রেট ডিটেকশন ও ইনসিডেন্ট রেসপন্স",
 adminSecBlockedIps:"ব্লক করা IP",
 adminSecFailedAlerts:"ব্যর্থ লগইন অ্যালার্ট (২৪ ঘণ্টা)",
 adminSecWafBlocks:"WAF ও বট প্রতিরোধ",
 adminSecActiveSessions:"সক্রিয় সেশন",
 adminSecLockdownEnable:"জরুরি লকডাউন চালু করুন",
 adminSecLockdownDisable:"লকডাউন বন্ধ করুন",
 adminSecRevokeAll:"সব সেশন বাতিল করুন",
 adminSecAckAlerts:"অ্যালার্ট স্বীকৃতি দিন",
 adminSecBlockIpPh:"সন্দেহজনক IP ঠিকানা (যেমন: 203.0.113.10)",
 adminSecBlockReasonPh:"কারণ (ঐচ্ছিক)",
 adminSecBlockIpBtn:"IP ব্লক করুন",
 adminSecUnblockBtn:"আনব্লক",
 adminSecBlockedListTitle:"ব্লক করা IP তালিকা",
 adminSecEventsTitle:"লাইভ সিকিউরিটি ও থ্রেট অডিট লগ",
 adminSecNoBlocked:"কোনো IP বর্তমানে ব্লক করা নেই।",
 adminSecNoEvents:"কোনো সিকিউরিটি ইভেন্ট নেই।",
 adminBackupsTitle:"অটোমেটেড ব্যাকআপ ও ডাটাবেজ রিকভারি",
 adminBackupCreateBtn:"এখনই স্ন্যাপশট তৈরি করুন",
 adminBackupRestoreBtn:"রিস্টোর করুন",
 adminBackupDownloadBtn:"ডাউনলোড",
 adminBackupRestoreConfirm:"এই ব্যাকআপ স্ন্যাপশট থেকে পুরো ডাটাবেজ রিস্টোর করবেন? রিস্টোরের আগে বর্তমান অবস্থার একটি সেফটি ব্যাকআপ নেওয়া হবে।",
 adminBackupCreatedMsg:"নতুন ব্যাকআপ স্ন্যাপশট তৈরি হয়েছে।",
 adminBackupRestoredMsg:"ব্যাকআপ থেকে সিস্টেম সফলভাবে রিস্টোর হয়েছে।",
 adminNoBackups:"এখনো কোনো ব্যাকআপ স্ন্যাপশট তৈরি হয়নি।"
});
Object.assign(translations.en,{
 authPasskeyLoginBtn:"Sign in with Passkey / Biometrics",
 authPasskeyMissing:"Passkeys (WebAuthn) are not supported in this browser.",
 authPasskeySuccess:"Signed in with Passkey successfully.",
 cloudTrashBtn:"Trash / File Recovery",
 cloudTrashHint:"Deleted files stay safely in Trash for 30 days. Restore or permanently purge files here.",
 cloudRestoreBtn:"Restore",
 cloudPurgeBtn:"Purge Forever",
 cloudRestoredDone:"File restored successfully.",
 cloudTrashEmpty:"Trash is empty.",
 cloudPurgeConfirm:"Permanently delete this file forever? This cannot be undone!",
 secEmailVerifyTitle:"Email Verification (6-Digit Code)",
 secEmailVerifyHint:"Verify ownership of your email address to harden account security.",
 secEmailSendCodeBtn:"Send Verification Code",
 secEmailVerifyBtn:"Verify Email",
 secEmailVerifiedDone:"Email address verified successfully.",
 secPasskeysTitle:"Passkey / Biometric Login (WebAuthn)",
 secPasskeysDesc:"Sign in securely without typing a password using device biometrics or security keys.",
 secPasskeyAddBtn:"Add Passkey",
 secPasskeyEmpty:"No passkeys registered yet.",
 secPasskeyRemoved:"Passkey removed.",
 secPasskeyAdded:"New Passkey registered successfully.",
 secActivityTitle:"Login Activity & Security Alerts",
 secActivityEmpty:"No recent login or security events.",
 secFailedAlertsBadge:"{count} alert(s)",
 adminToggleRequireMfa:"Require Admin Panel MFA / Passcode step-up",
 adminTrashedFiles:"Recycle Bin / File Recovery (30 Days)",
 adminRestoreBtn:"Restore",
 adminPurgeBtn:"Purge",
 adminSecMonitorTitle:"Security Monitoring, Threat Detection & Incident Response",
 adminSecBlockedIps:"Blocked IPs",
 adminSecFailedAlerts:"Failed Login Alerts (24h)",
 adminSecWafBlocks:"WAF & Bot Blocks",
 adminSecActiveSessions:"Active Sessions",
 adminSecLockdownEnable:"Enable Emergency Lockdown",
 adminSecLockdownDisable:"Disable Lockdown",
 adminSecRevokeAll:"Revoke All Sessions",
 adminSecAckAlerts:"Acknowledge Alerts",
 adminSecBlockIpPh:"Suspicious IP address (e.g. 203.0.113.10)",
 adminSecBlockReasonPh:"Reason (optional)",
 adminSecBlockIpBtn:"Block IP",
 adminSecUnblockBtn:"Unblock",
 adminSecBlockedListTitle:"Blocked IP Addresses",
 adminSecEventsTitle:"Live Security & Threat Audit Log",
 adminSecNoBlocked:"No blocked IP addresses.",
 adminSecNoEvents:"No security events recorded yet.",
 adminBackupsTitle:"Automated Backups & Database Recovery",
 adminBackupCreateBtn:"Create Snapshot Now",
 adminBackupRestoreBtn:"Restore",
 adminBackupDownloadBtn:"Download",
 adminBackupRestoreConfirm:"Restore system stores from this backup snapshot? A pre-restore safety snapshot will be created automatically.",
 adminBackupCreatedMsg:"Backup snapshot created.",
 adminBackupRestoredMsg:"System restored successfully from backup snapshot.",
 adminNoBackups:"No backup snapshots created yet."
});
Object.assign(translations.bn,{
 smartHisabSubtitle:"স্মার্ট হিসাব, স্মার্ট ব্যবসা",
 onlineStatus:"অনলাইন",
 offlineStatus:"অফলাইন",
 premiumPlanTitle:"প্রিমিয়াম প্ল্যান",
 subActiveLabel:"সক্রিয় আছে",
 subTrialLabel:"ফ্রি ট্রায়াল চলছে",
 subExpiredLabel:"মেয়াদ শেষ — রিনিউ করুন",
 searchPlaceholderFull:"পণ্য, লেনদেন, বা কিছু খুঁজুন...",
 secureConnection:"সুরক্ষিত সংযোগ",
 dataBackupBtn:"ডাটা ব্যাকআপ",advanceAmount:"অগ্রিম টাকা",orderStatus:"অর্ডারের অবস্থা",statusPending:"অপেক্ষমাণ",statusDone:"সম্পন্ন",statusDelivered:"ডেলিভারি হয়েছে",printReceipt:"রসিদ প্রিন্ট",
 downloadPdfShort:"PDF ডাউনলোড",
 heroBannerSubtitle:"আপনার ব্যবসার হিসাব এখন আরও সহজ, আরও নিরাপদ!",
 heroFeatReliable:"নিরাপদ ও নির্ভরযোগ্য",
 heroFeatWallet:"বিকাশ-নগদ সাপোর্ট",
 heroFeatCloud:"ক্লাউড স্টোরেজ",
 heroFeatDevices:"সকল ডিভাইস সাপোর্ট",
 totalProductsKpi:"মোট পণ্য ও স্টক",
 productsKpiCaption:"সক্রিয় ইনভেন্টরি",
 salesOverviewTitle:"বিক্রির সারসংক্ষেপ",
 range7d:"৭ দিন",
 range30d:"৩০ দিন",
 range90d:"৯০ দিন",
 range1y:"১ বছর",
 chartLegendSales:"বিক্রি",
 chartLegendProfit:"লাভ",
 quickActionsTitle:"দ্রুত কার্যক্রম",
 viewAllArrow:"সব দেখুন",
 fileUploadQuick:"ফাইল আপলোড",
 viewReportsQuick:"রিপোর্ট দেখুন",
 invStatusTitle:"ইনভেন্টরি স্ট্যাটাস",
 invTotalLabel:"মোট পণ্য",
 invAvailableLabel:"উপলব্ধ পণ্য",
 invLowLabel:"কম পণ্য",
 invOutLabel:"স্টক আউট",
 recentTxTitle:"সাম্প্রতিক লেনদেন",
 secCardTitle:"আপনার অ্যাকাউন্ট নিরাপদ",
 secCardSubtitle:"সকল ডাটা এনক্রিপ্টেড এবং সম্পূর্ণ নিরাপদ",
 secCardCta:"নিরাপত্তা সেটিংস",
 invFootSummary:"স্টকে আছে: {ok} | কম: {low}",
 txSalePrefix:"বিক্রি",
 txDuePrefix:"বাকি",
 txEmptyRecent:"সাম্প্রতিক কোনো লেনদেন এখনো যোগ হয়নি।",
 secActiveMfaHint:"সুরক্ষিত এনক্রিপশন ও ২-ধাপের MFA সুরক্ষা চালু আছে",
 quickUploadFile:"ফাইল আপলোড",
 recentTransactionsTitle:"সাম্প্রতিক লেনদেন",
 adminSearchPlaceholder:"সার্চ করুন...",
 adminSystemOnline:"সিস্টেম অনলাইন",
 adminHeroTagline:"স্মার্ট বিজনেস, স্মার্ট হিসাব — এগিয়ে থাকুন সবসময়!",
 adminCosmicUsersLbl:"মোট ব্যবহারকারী",
 adminCosmicTxLbl:"মোট লেনদেন",
 adminCosmicIncomeLbl:"মোট আয়",
 adminCosmicExpenseLbl:"মোট ব্যয়",
 adminCosmicChartTitle:"আয়ের সারসংক্ষেপ",
 adminCosmicLegendIn:"আয়",
 adminCosmicLegendOut:"ব্যয়",
 adminQNewUser:"নতুন ব্যবহারকারী",
 adminQNewSub:"নতুন সাবস্ক্রিপশন",
 adminQVerifyPay:"পেমেন্ট যাচাই",
 adminRecentUsersTitle:"সাম্প্রতিক ব্যবহারকারী",
 adminSystemStatusTitle:"সিস্টেম স্ট্যাটাস",
 adminAllGoodBadge:"সব ঠিক আছে",
 adminDbLabel:"ডাটাবেস",
 adminStorageLabel:"ফাইল স্টোরেজ",
 adminHealthyLabel:"সুস্থ",
 adminServerLoadLabel:"সার্ভার লোড",
 adminMemoryUseLabel:"মেমরি ব্যবহার",
 adminViewAllArrow:"সকল দেখুন →",
 adminStatusSuccess:"সফল",
 adminNoUsers:"কোনো ব্যবহারকারী পাওয়া যায়নি।",
 salesHistoryTitle:"বিক্রি ও লেনদেন ইতিহাস",
 salesHistoryHint:"ভুল বিক্রি মুছুন বা রিভার্স করলে স্টক স্বয়ংক্রিয়ভাবে ফেরত যোগ হবে।",
 reverseSaleBtn:"মুছুন / রিভার্স",
 searchNoMatch:"\"{q}\" এর সাথে মিল কোনো পণ্য বা লেনদেন পাওয়া যায়নি।",
 clearSearchBtn:"সার্চ রিসেট",
 noSalesYet:"এখনও কোনো বিক্রি রেকর্ড হয়নি।",
 onlineDeleteListingPrompt:"এই অনলাইন লিস্টিংটি মুছে ফেলবেন?",
 onlineListingDeleted:"অনলাইন লিস্টিং মুছে ফেলা হয়েছে।",
 editRecordBtn:"সম্পাদনা",
 emptyActionsHint:"অ্যাকশন কলাম: সম্পাদনা ও মুছুন"
});
Object.assign(translations.en,{
 smartHisabSubtitle:"Smart Accounts, Smart Business",
 onlineStatus:"Online",
 offlineStatus:"Offline",
 premiumPlanTitle:"Premium Plan",
 subActiveLabel:"Active",
 subTrialLabel:"Free Trial Active",
 subExpiredLabel:"Expired — Renew Plan",
 searchPlaceholderFull:"Search products, transactions, or anything...",
 secureConnection:"Secure Connection",
 dataBackupBtn:"Data Backup",advanceAmount:"Advance",orderStatus:"Order Status",statusPending:"Pending",statusDone:"Done",statusDelivered:"Delivered",printReceipt:"Print Receipt",
 downloadPdfShort:"Download PDF",
 heroBannerSubtitle:"Managing your business accounts is now simpler and safer!",
 heroFeatReliable:"Safe & Reliable",
 heroFeatWallet:"bKash & Nagad Ready",
 heroFeatCloud:"Cloud Storage",
 heroFeatDevices:"All Device Support",
 totalProductsKpi:"Total Products & Stock",
 productsKpiCaption:"Active Inventory",
 salesOverviewTitle:"Sales Overview",
 range7d:"7 Days",
 range30d:"30 Days",
 range90d:"90 Days",
 range1y:"1 Year",
 chartLegendSales:"Sales",
 chartLegendProfit:"Profit",
 quickActionsTitle:"Quick Actions",
 viewAllArrow:"View All",
 fileUploadQuick:"File Upload",
 viewReportsQuick:"View Reports",
 invStatusTitle:"Inventory Status",
 invTotalLabel:"Total Products",
 invAvailableLabel:"In Stock",
 invLowLabel:"Low Stock",
 invOutLabel:"Out of Stock",
 recentTxTitle:"Recent Transactions",
 secCardTitle:"Your Account Is Protected",
 secCardSubtitle:"All workspace data is encrypted and securely backed up",
 secCardCta:"Security Settings",
 invFootSummary:"In Stock: {ok} | Low: {low}",
 txSalePrefix:"Sale",
 txDuePrefix:"Due",
 txEmptyRecent:"No recent transactions recorded yet.",
 secActiveMfaHint:"Encrypted workspace with 2-step MFA protection enabled",
 quickUploadFile:"File Upload",
 recentTransactionsTitle:"Recent Transactions",
 adminSearchPlaceholder:"Search...",
 adminSystemOnline:"System Online",
 adminHeroTagline:"Smart Business, Smart Accounts — Always Stay Ahead!",
 adminCosmicUsersLbl:"Total Users",
 adminCosmicTxLbl:"Total Transactions",
 adminCosmicIncomeLbl:"Total Income",
 adminCosmicExpenseLbl:"Total Expense",
 adminCosmicChartTitle:"Income Overview",
 adminCosmicLegendIn:"Income",
 adminCosmicLegendOut:"Expense",
 adminQNewUser:"New User",
 adminQNewSub:"New Subscription",
 adminQVerifyPay:"Verify Payment",
 adminRecentUsersTitle:"Recent Users",
 adminSystemStatusTitle:"System Status",
 adminAllGoodBadge:"All Good",
 adminDbLabel:"Database",
 adminStorageLabel:"File Storage",
 adminHealthyLabel:"Healthy",
 adminServerLoadLabel:"Server Load",
 adminMemoryUseLabel:"Memory Usage",
 adminViewAllArrow:"View All →",
 adminStatusSuccess:"Success",
 adminNoUsers:"No users found.",
 salesHistoryTitle:"Sales & Transaction History",
 salesHistoryHint:"Deleting/reversing a sale restores the sold quantity back to product stock.",
 reverseSaleBtn:"Delete / Reverse",
 searchNoMatch:"No products or transactions matched \"{q}\".",
 clearSearchBtn:"Clear search",
 noSalesYet:"No sales recorded yet.",
 onlineDeleteListingPrompt:"Delete this online listing?",
 onlineListingDeleted:"Online listing removed.",
 editRecordBtn:"Edit",
 emptyActionsHint:"Actions available: Edit & Delete"
});
const fullBangladeshDistricts=[
 ["all","All (সকল জেলা)","All (All Districts)"],
 ["barguna","বরগুনা","Barguna"],["barishal","বরিশাল","Barishal"],["bhola","ভোলা","Bhola"],["jhalokati","ঝালকাঠি","Jhalokati"],["patuakhali","পটুয়াখালী","Patuakhali"],["pirojpur","পিরোজপুর","Pirojpur"],
 ["bandarban","বান্দরবান","Bandarban"],["brahmanbaria","ব্রাহ্মণবাড়িয়া","Brahmanbaria"],["chandpur","চাঁদপুর","Chandpur"],["chattogram","চট্টগ্রাম","Chattogram"],["cumilla","কুমিল্লা","Cumilla"],["coxsbazar","কক্সবাজার","Cox's Bazar"],["feni","ফেনী","Feni"],["khagrachhari","খাগড়াছড়ি","Khagrachhari"],["lakshmipur","লক্ষ্মীপুর","Lakshmipur"],["noakhali","নোয়াখালী","Noakhali"],["rangamati","রাঙামাটি","Rangamati"],
 ["dhaka","ঢাকা","Dhaka"],["faridpur","ফরিদপুর","Faridpur"],["gazipur","গাজীপুর","Gazipur"],["gopalganj","গোপালগঞ্জ","Gopalganj"],["kishoreganj","কিশোরগঞ্জ","Kishoreganj"],["madaripur","মাদারীপুর","Madaripur"],["manikganj","মানিকগঞ্জ","Manikganj"],["munshiganj","মুন্সিগঞ্জ","Munshiganj"],["narayanganj","নারায়ণগঞ্জ","Narayanganj"],["narsingdi","নরসিংদী","Narsingdi"],["rajbari","রাজবাড়ী","Rajbari"],["shariatpur","শরীয়তপুর","Shariatpur"],["tangail","টাঙ্গাইল","Tangail"],
 ["bagerhat","বাগেরহাট","Bagerhat"],["chuadanga","চুয়াডাঙ্গা","Chuadanga"],["jashore","যশোর","Jashore"],["jhenaidah","ঝিনাইদহ","Jhenaidah"],["khulna","খুলনা","Khulna"],["kushtia","কুষ্টিয়া","Kushtia"],["magura","মাগুরা","Magura"],["meherpur","মেহেরপুর","Meherpur"],["narail","নড়াইল","Narail"],["satkhira","সাতক্ষীরা","Satkhira"],
 ["jamalpur","জামালপুর","Jamalpur"],["mymensingh","ময়মনসিংহ","Mymensingh"],["netrokona","নেত্রকোনা","Netrokona"],["sherpur","শেরপুর","Sherpur"],
 ["bogura","বগুড়া","Bogura"],["chapainawabganj","চাঁপাইনবাবগঞ্জ","Chapainawabganj"],["joypurhat","জয়পুরহাট","Joypurhat"],["naogaon","নওগাঁ","Naogaon"],["natore","নাটোর","Natore"],["pabna","পাবনা","Pabna"],["rajshahi","রাজশাহী","Rajshahi"],["sirajganj","সিরাজগঞ্জ","Sirajganj"],
 ["dinajpur","দিনাজপুর","Dinajpur"],["gaibandha","গাইবান্ধা","Gaibandha"],["kurigram","কুড়িগ্রাম","Kurigram"],["lalmonirhat","লালমনিরহাট","Lalmonirhat"],["nilphamari","নীলফামারী","Nilphamari"],["panchagarh","পঞ্চগড়","Panchagarh"],["rangpur","রংপুর","Rangpur"],["thakurgaon","ঠাকুরগাঁও","Thakurgaon"],
 ["habiganj","হবিগঞ্জ","Habiganj"],["moulvibazar","মৌলভীবাজার","Moulvibazar"],["sunamganj","সুনামগঞ্জ","Sunamganj"],["sylhet","সিলেট","Sylhet"]
].map(([value,bn,en])=>({value,bn,en}));
const bangladeshDistricts=[
 ["all","All (সকল জেলা)","All (All Districts)"]
].map(([value,bn,en])=>({value,bn,en}));
const barcodeVideo=$("barcode-video"),barcodeCameraStatus=$("barcode-camera-status"),barcodeStartBtn=$("barcode-start-btn"),barcodeStopBtn=$("barcode-stop-btn");
const barcodePriceForm=$("barcode-price-form"),barcodePriceInput=$("barcode-price-input"),productPhotoForm=$("product-photo-form"),productPhotoInput=$("product-photo-input");
let barcodeStream=null,barcodeDetector=null,barcodeFrame=null,barcodeScanning=false,lastScannedBarcode="";
function findInventoryProduct(code){
 const normalized=normalizeBarcode(code);
 return productsData.find(product=>product.barcode&&normalizeBarcode(product.barcode)===normalized);
}
function displayProductName(name){return CH?.displayProductName?CH.displayProductName(name):String(name||"");}
function safeProductImage(product){const raw=CH?.safeProductImageUrl?CH.safeProductImageUrl(product?.img||""):(product?.img||"");return sanitizeImageUrl(raw);}
function productImagePlaceholder(product){
 const ph=document.createElement("div");ph.className="online-product-image online-product-placeholder";ph.setAttribute("role","img");ph.setAttribute("aria-label",displayProductName(product?.name||"পণ্য"));
 const icon=document.createElement("i");icon.className="fa-solid fa-box-open";icon.setAttribute("aria-hidden","true");
 const label=document.createElement("span");label.textContent=product?.category||"পণ্যের ছবি নেই";ph.append(icon,label);return ph;
}
function appendProductImage(card,product){
 const safe=safeProductImage(product);
 if(!safe){card.appendChild(productImagePlaceholder(product));return;}
 const image=document.createElement("img");image.className="online-product-image";image.src=safe;image.alt=displayProductName(product.name||"");image.loading="lazy";image.decoding="async";
 image.dataset.photoTitle=displayProductName(product.name||"");image.dataset.photoMeta=[product.category,"৳"+(Number.isFinite(Number(product.sellPrice))?Number(product.sellPrice):0)].filter(Boolean).join(" · ");
 image.addEventListener("error",()=>image.replaceWith(productImagePlaceholder(product)),{once:true});card.appendChild(image);
}
function renderOnlineProducts(products){
 const container=$("online-products-list");
 container.replaceChildren();
 products.forEach(product=>{
  const card=document.createElement("article");
  card.className="online-product-card";
  const safeOnlineImg=safeProductImage(product);
  appendProductImage(card,product);
  const info=document.createElement("div");
  info.className="online-product-info";
  const name=document.createElement("h3");
  name.textContent=displayProductName(product.name||"");
  info.appendChild(name);
  if(product.category){
   const category=document.createElement("p");
   category.className="online-product-category";
   category.textContent=product.category;
   info.appendChild(category);
  }
  const price=Number(product.sellPrice);
  const priceRow=document.createElement("div");
  priceRow.className="online-product-price-row";
  const priceText=document.createElement("strong");
  priceText.className="online-product-price";
  priceText.textContent="৳"+(Number.isFinite(price)?price.toLocaleString(language==="en"?"en-US":"bn-BD"):"0");
  const actions=document.createElement("div");
  actions.className="online-card-actions";
  const isUploader=Boolean(currentUser&&product.ownerUid&&product.ownerUid===currentUser.uid);
  if(isUploader){
   const editOnlineBtn=document.createElement("button");
   editOnlineBtn.type="button";
   editOnlineBtn.className="small-btn edit-btn online-card-edit-btn";
   editOnlineBtn.textContent=t("updateBtn");
   editOnlineBtn.addEventListener("click",()=>{
    if(!requireLogin()||!currentUser||product.ownerUid!==currentUser.uid){
     alert(t("onlineUploaderOnlyError"));
     return;
    }
    const owned=productsData.find(x=>x.id===product.sourceProductId);
    if(owned)openEditProductModal(owned,{forceOnlineSync:true});
    else openEditOnlineListingModal(product);
   });
   actions.appendChild(editOnlineBtn);
   const isOrphan=Boolean(currentUser&&productsData&&!productsData.some(x=>x.id===product.sourceProductId));
   if(isOrphan||isAdminMenuVisible()){
    const delOnlineBtn=document.createElement("button");
    delOnlineBtn.type="button";
    delOnlineBtn.className="small-btn danger online-card-del-btn";
    delOnlineBtn.textContent=t("delete");
    delOnlineBtn.addEventListener("click",async()=>{
     if(!requireLogin()||!currentUser)return;
     if(!(await showConfirmDialog(t("onlineDeleteListingPrompt"),{danger:true})))return;
     try{
      await deleteDoc(doc(db,"onlineProducts",product.id));
      showToast(t("onlineListingDeleted"),"success");
      const df=$("online-district-filter");
      loadOnlineProducts(df?.value||"all");
     }catch(err){alert(t("actionFailed")+err.message)}
    });
    actions.appendChild(delOnlineBtn);
   }
  }
  const addItemBtn=document.createElement("button");
  addItemBtn.type="button";
  addItemBtn.className="small-btn online-card-add-btn";
  addItemBtn.textContent="+ "+t("add");
  addItemBtn.addEventListener("click",()=>openProductModal("",{
   fromOnlineCard:true,
   sourceOwnerUid:product.ownerUid||"",
   prefill:{
    name:product.name||"",
    category:product.category||"",
    sellPrice:Number.isFinite(price)?price:"",
    img:safeOnlineImg||"",
    productType:isElectronicsProduct(product)?"electronics":"general"
   }
  }));
  actions.appendChild(addItemBtn);
  priceRow.append(priceText,actions);
  info.appendChild(priceRow);
  card.appendChild(info);
  container.appendChild(card);
 });
}
function getOnlineDistrictLabel(value){
 const found=fullBangladeshDistricts.find(d=>d.value===value);
 if(!found)return value==="all"?(language==="en"?"All Districts":"সকল জেলা"):String(value||"");
 return found[language]||found.bn||value;
}
async function loadOnlineProducts(district){
 const status=$("online-products-status"),list=$("online-products-list"),request=++onlineCatalogRequest;
 const subtitleEl=document.querySelector("#page-online-products .page-subtitle");
 list.replaceChildren();
 if(!district){status.textContent=t("onlineChooseDistrict");return}
 const distLabel=getOnlineDistrictLabel(district);
 if(subtitleEl){
  subtitleEl.textContent=district==="all"
   ?(language==="en"?"Showing published products from all districts.":"সকল জেলায় প্রকাশিত পণ্যের তালিকা দেখুন।")
   :(language==="en"?`Showing published products in ${distLabel} district.`:`${distLabel} জেলায় প্রকাশিত পণ্যের তালিকা দেখুন।`);
 }
 status.textContent=t("onlineLoading");
 if(typeof renderSkeletonCards==="function")renderSkeletonCards(list,4,true);
 if(typeof triggerPageLoadBar==="function")triggerPageLoadBar(540);
 try{
  const withTimeout=(promise,ms)=>Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error(language==="en"?"Timed out":"সময় শেষ")),ms))]);
  const wsPromise=withTimeout(fetchWorkspaceDocs("onlineProducts","?district="+encodeURIComponent(district)),6000).catch(()=>[]);
  const fbPromise=(async()=>{
   if(!(db&&fbGetDocs&&fbCollection))return [];
   try{
    const target=district==="all"
     ?fbCollection(db,"onlineProducts")
     :(fbQuery&&fbWhere?fbQuery(fbCollection(db,"onlineProducts"),fbWhere("district","==",district)):fbCollection(db,"onlineProducts"));
    const snapshot=await withTimeout(fbGetDocs(target),6000);
    return snapshot.docs.map(item=>({id:item.id,...item.data()}));
   }catch{return []}
  })();
  // Paint whichever source answers first; merge when both settle.
  Promise.race([wsPromise,fbPromise]).then(first=>{
   if(request!==onlineCatalogRequest||!Array.isArray(first)||!first.length)return;
   renderOnlineProducts(first.filter(p=>district==="all"||p.district===district));
  }).catch(()=>{});
  const [wsDocs,fbDocs]=await Promise.all([wsPromise,fbPromise]);
  if(request!==onlineCatalogRequest)return;
  const merged=new Map();
  [...fbDocs,...wsDocs].forEach(p=>{if(p&&p.id)merged.set(p.id,p)});
  const products=[...merged.values()].filter(p=>district==="all"||p.district===district);
  renderOnlineProducts(products);
  status.textContent=products.length
   ?`${distLabel} — ${t("onlineFoundProducts").replace("{count}",String(products.length))}`
   :(district==="all"?t("onlineNoProducts"):(language==="en"?`No published products found in ${distLabel}.`:`${distLabel} জেলায় কোনো প্রকাশিত পণ্য পাওয়া যায়নি।`));
 }catch(error){
  if(request!==onlineCatalogRequest)return;
  status.innerHTML="";
  const msg=document.createElement("span");msg.textContent=t("onlineLoadError")+friendlyDataError(error);
  const retry=document.createElement("button");retry.type="button";retry.className="small-btn";retry.textContent=language==="en"?"Retry":"আবার চেষ্টা করুন";
  retry.addEventListener("click",()=>loadOnlineProducts(district));
  status.append(msg,document.createTextNode(" "),retry);
 }
}

// ── Public Customer Page ──────────────────────────────────────────────────
// Data-driven from businessSettings (mirrored to publicShopProfiles for
// logged-out visitors) + onlineProducts. No invented shop info/prices.
const CH = (typeof window !== "undefined" && window.SeraCustomerHelpers) || null;
let customerProfile = null;
let customerProductsCache = [];
const CUSTOMER_SERVICES = [
  { icon: "fa-camera-retro", title: "স্টুডিও / ছবি প্রিন্ট", desc: "পাসপোর্ট ছবি, স্টুডিও ফটো ও ছবি প্রিন্টের কাজ।" },
  { icon: "fa-laptop", title: "কম্পিউটার সার্ভিস", desc: "উইন্ডোজ সেটআপ, সফটওয়্যার, মেরামত ও হার্ডওয়্যার আপগ্রেড।" },
  { icon: "fa-graduation-cap", title: "স্কুল/কলেজ ফর্ম ও ডকুমেন্ট", desc: "ভর্তি ফর্ম, আবেদন ও শিক্ষার্থীদের ডকুমেন্টের কাজ।" },
  { icon: "fa-print", title: "কার্ড / ফটো প্রিন্ট", desc: "কার্ড, ফটো ও ডকুমেন্ট প্রিন্টের অর্ডার।" },
  { icon: "fa-money-bill-transfer", title: "বিকাশ এজেন্ট সার্ভিস", desc: "ক্যাশ ইন, ক্যাশ আউট, টাকা পাঠানো, পেমেন্ট ও বিল পরিশোধ।" },
  { icon: "fa-mobile-screen", title: "নগদ এজেন্ট সার্ভিস", desc: "ক্যাশ ইন, ক্যাশ আউট, টাকা পাঠানো, পেমেন্ট ও বিল পরিশোধ।" },
  { icon: "fa-tv", title: "ইলেকট্রনিক্স / পণ্য", desc: "ইলেকট্রনিক্স ও দোকানের পণ্য — অনলাইন তালিকায় দাম দেখুন।" }
];
function isCustomerMode() {
  try {
    if (/^\/customer\/?$/i.test(location.pathname || "")) return true;
    if (/^#customer(\/|$)/i.test(location.hash || "")) return true;
    const q = new URLSearchParams(location.search || "");
    return q.get("customer") === "1" || Boolean(q.get("shop"));
  } catch { return false; }
}
function customerShopUidParam() {
  try {
    const q = new URLSearchParams(location.search || "");
    const fromQuery = String(q.get("shop") || "").trim();
    if (/^[a-zA-Z0-9_-]{1,128}$/.test(fromQuery)) return fromQuery;
    const hashMatch = String(location.hash || "").match(/^#customer\/([a-zA-Z0-9_-]{1,128})/i);
    return hashMatch ? hashMatch[1] : "";
  } catch { return ""; }
}
function customerWhatsAppNumber(profile) {
  if (!CH || !profile) return "";
  return CH.normalizeBdMobile(profile.businessWhatsapp) || CH.normalizeBdMobile(profile.businessPhone);
}
function profileFromSettingsInputs() {
  return {
    ownerUid: currentUser?.uid || "",
    businessName: $("business-name")?.value?.trim() || "",
    businessPhone: $("business-phone")?.value?.trim() || "",
    businessAddress: $("business-address")?.value?.trim() || "",
    businessWhatsapp: $("business-whatsapp")?.value?.trim() || "",
    businessHours: $("business-hours")?.value?.trim() || "",
    facebookUrl: $("business-facebook")?.value?.trim() || "",
    onlineEnabled: Boolean(onlineEnabled),
    onlineDistrict: onlineDistrict || "",
    showExactStock: Boolean($("business-show-exact-stock")?.checked),
    publicShopId: ensurePublicShopId()
  };
}
function publicShopProfileData(merged, uid) {
  const m = merged || {};
  return {
    ownerUid: uid,
    businessName: String(m.businessName || "").slice(0, 200),
    businessPhone: String(m.businessPhone || "").slice(0, 32),
    businessAddress: String(m.businessAddress || "").slice(0, 400),
    businessWhatsapp: String(m.businessWhatsapp || "").slice(0, 32),
    businessHours: CH ? CH.sanitizeBusinessHours(m.businessHours) : String(m.businessHours || "").trim().slice(0, 200),
    facebookUrl: CH ? CH.sanitizeFacebookUrl(m.facebookUrl || "") : "",
    onlineEnabled: Boolean(m.onlineEnabled),
    onlineDistrict: String(m.onlineDistrict || "").slice(0, 64),
    showExactStock: Boolean(m.showExactStock),
    publicShopId: ensurePublicShopId(m.publicShopId),
    updatedAt: new Date().toISOString()
  };
}
async function mirrorPublicShopProfile(merged) {
  if (!currentUser?.uid) return;
  const profile = publicShopProfileData(merged, currentUser.uid);
  try {
    if (isWorkspaceMode()) {
      await addDoc(collection(db, "publicShopProfiles"), { id: currentUser.uid, ...profile });
    } else if (db && fbSetDoc && fbDoc) {
      await fbSetDoc(fbDoc(db, "publicShopProfiles", currentUser.uid), profile);
    }
    window.__seraPublicProfileMirrorError = "";
  } catch (err) {
    // Settings themselves saved; public mirror needs updated rules published.
    console.warn("Public shop profile mirror failed (publish updated firestore.rules):", err?.message || err);
    window.__seraPublicProfileMirrorError = String(err?.message || err || "");
  }
}
let currentPublicShopId = "";
function isPublicShopId(v) { return /^shop_[a-f0-9]{16,32}$/.test(String(v || "")); }
function ensurePublicShopId(existing) {
  if (isPublicShopId(existing)) { currentPublicShopId = existing; return existing; }
  if (isPublicShopId(currentPublicShopId)) return currentPublicShopId;
  try {
    const saved = currentUser?.uid ? localStorage.getItem("sera-public-shop-id:" + currentUser.uid) : "";
    if (isPublicShopId(saved)) { currentPublicShopId = saved; return saved; }
  } catch {}
  const bytes = new Uint8Array(10);
  (window.crypto || crypto).getRandomValues(bytes);
  currentPublicShopId = "shop_" + [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
  try { if (currentUser?.uid) localStorage.setItem("sera-public-shop-id:" + currentUser.uid, currentPublicShopId); } catch {}
  return currentPublicShopId;
}
function updateCustomerPageLink(uid) {
  const input = $("customer-page-link"), openBtn = $("customer-page-open-btn");
  const signedIn = Boolean(uid || currentUser?.uid);
  // Share link carries an opaque public shop id, never the account UID.
  const link = signedIn
    ? `${location.origin}/customer?shop=${encodeURIComponent(ensurePublicShopId())}`
    : `${location.origin}/customer`;
  if (input) input.value = signedIn ? link : "";
  if (openBtn) openBtn.href = link;
}
function renderCustomerServices(profile) {
  const grid = $("customer-services-grid");
  if (!grid) return;
  grid.replaceChildren();
  const shopName = profile?.businessName?.trim() || "সেরা বিজনেস হাব";
  const waNumber = customerWhatsAppNumber(profile);
  CUSTOMER_SERVICES.forEach(service => {
    const card = document.createElement("article");
    card.className = "customer-service-card";
    const icon = document.createElement("i");
    icon.className = `fa-solid ${service.icon} customer-service-ic`;
    icon.setAttribute("aria-hidden", "true");
    const title = document.createElement("h3");
    title.textContent = service.title;
    const desc = document.createElement("p");
    desc.textContent = service.desc;
    const price = document.createElement("p");
    price.className = "customer-service-price";
    price.textContent = waNumber ? "দাম জানতে WhatsApp করুন" : (CH&&CH.telLink(profile?.businessPhone||"") ? "দাম জানতে কল করুন" : "যোগাযোগের নম্বর দেওয়া নেই");
    card.append(icon, title, desc, price);
    if (CH && waNumber) {
      const btn = document.createElement("a");
      btn.className = "btn btn-secondary small-btn";
      btn.href = CH.buildWhatsAppLink(waNumber, CH.serviceOrderMessage(shopName, service.title));
      btn.target = "_blank";
      btn.rel = "noopener noreferrer";
      btn.style.textDecoration = "none";
      btn.innerHTML = '<i class="fa-brands fa-whatsapp"></i> WhatsApp-এ জিজ্ঞেস করুন';
      card.appendChild(btn);
    } else if (CH && CH.telLink(profile?.businessPhone || "")) {
      const btn = document.createElement("a");
      btn.className = "btn btn-secondary small-btn";
      btn.href = CH.telLink(profile.businessPhone);
      btn.style.textDecoration = "none";
      btn.innerHTML = '<i class="fa-solid fa-phone"></i> কল করুন';
      card.appendChild(btn);
    }
    grid.appendChild(card);
  });
}
function renderCustomerProducts(products, profile) {
  const grid = $("customer-products-grid"), status = $("customer-products-status");
  if (!grid || !status) return;
  grid.replaceChildren();
  const shopName = profile?.businessName?.trim() || "সেরা বিজনেস হাব";
  const waNumber = customerWhatsAppNumber(profile);
  const callHref = CH ? CH.telLink(profile?.businessPhone || "") : "";
  (products || []).forEach(product => {
    const card = document.createElement("article");
    card.className = "online-product-card";
    appendProductImage(card, product);
    const info = document.createElement("div");
    info.className = "online-product-info";
    const name = document.createElement("h3");
    name.textContent = displayProductName(product.name || "");
    info.appendChild(name);
    if (product.category) {
      const category = document.createElement("p");
      category.className = "online-product-category";
      category.textContent = product.category;
      info.appendChild(category);
    }
    if (product.district && product.district !== "all") {
      const district = document.createElement("p");
      district.className = "customer-product-district";
      district.textContent = getOnlineDistrictLabel(product.district) + " জেলা";
      info.appendChild(district);
    }
    const stock = Number(product.stock);
    if (Number.isFinite(stock)) {
      const stockEl = document.createElement("p");
      stockEl.className = "customer-product-stock";
      stockEl.textContent = stock > 0 ? (profile?.showExactStock===true?`স্টকে আছে: ${stock.toLocaleString("bn-BD")}টি`:"স্টকে আছে") : "স্টক শেষ";
      info.appendChild(stockEl);
    }
    const priceRow = document.createElement("div");
    priceRow.className = "online-product-price-row";
    const priceText = document.createElement("strong");
    priceText.className = "online-product-price";
    priceText.textContent = CH ? CH.formatPriceBn(product.sellPrice) : "";
    priceRow.appendChild(priceText);
    const actions = document.createElement("div");
    actions.className = "online-card-actions";
    if (CH && waNumber && stock !== 0) {
      const orderBtn = document.createElement("a");
      orderBtn.className = "small-btn customer-cta-whatsapp";
      orderBtn.href = CH.buildWhatsAppLink(waNumber, CH.productOrderMessage(shopName, product));
      orderBtn.target = "_blank";
      orderBtn.rel = "noopener noreferrer";
      orderBtn.style.cssText = "display:inline-flex;align-items:center;gap:6px;padding:8px 12px;border-radius:9px;text-decoration:none;font-weight:700";
      orderBtn.innerHTML = '<i class="fa-brands fa-whatsapp"></i> অর্ডার করুন';
      actions.appendChild(orderBtn);
    } else if (callHref && stock !== 0) {
      const callBtn = document.createElement("a");
      callBtn.className = "small-btn btn-secondary";
      callBtn.href = callHref;
      callBtn.style.textDecoration = "none";
      callBtn.innerHTML = '<i class="fa-solid fa-phone"></i> কল করে অর্ডার';
      actions.appendChild(callBtn);
    }
    priceRow.appendChild(actions);
    info.appendChild(priceRow);
    card.appendChild(info);
    grid.appendChild(card);
  });
  status.textContent = products?.length
    ? `${products.length.toLocaleString("bn-BD")}টি পণ্য পাওয়া গেছে।`
    : (profile?.ownerUid
      ? (waNumber||callHref ? "এখনো কোনো অনলাইন পণ্য প্রকাশিত হয়নি। সার্ভিসের জন্য কল বা WhatsApp করুন।" : "এখনো কোনো অনলাইন পণ্য প্রকাশিত হয়নি এবং দোকানের যোগাযোগের নম্বর দেওয়া নেই।")
      : "নির্দিষ্ট দোকানের কাস্টমার পেজ দেখতে দোকানদারের দেওয়া লিংকটি ব্যবহার করুন।");
}
function renderCustomerPage(profile, products) {
  customerProfile = profile || {};
  if (Array.isArray(products)) customerProductsCache = products;
  const shopName = String(customerProfile.businessName || "").trim() || "সেরা বিজনেস হাব";
  document.title = shopName + " | কাস্টমার পেজ";
  if ($("customer-brand-name")) $("customer-brand-name").textContent = shopName;
  if ($("customer-shop-name")) $("customer-shop-name").textContent = shopName;
  if ($("customer-footer-name")) $("customer-footer-name").textContent = shopName;
  const metaParts = [];
  const publicHours = CH ? CH.sanitizeBusinessHours(customerProfile.businessHours) : String(customerProfile.businessHours || "").trim();
  if (publicHours) metaParts.push("🕐 " + publicHours);
  if (customerProfile.businessAddress) metaParts.push("📍 " + customerProfile.businessAddress);
  const meta = $("customer-hero-meta");
  if (meta) {
    meta.textContent = metaParts.join("  ·  ");
    meta.hidden = metaParts.length === 0;
  }
  const callBtn = $("customer-call-btn");
  const callHref = CH ? CH.telLink(customerProfile.businessPhone || "") : "";
  if (callBtn) {
    callBtn.hidden = !callHref;
    if (callHref) callBtn.href = callHref;
  }
  const waBtn = $("customer-whatsapp-btn");
  const waNumber = customerWhatsAppNumber(customerProfile);
  if (waBtn) {
    waBtn.hidden = !(CH && waNumber);
    if (CH && waNumber) {
      waBtn.href = CH.buildWhatsAppLink(waNumber, `আসসালামু আলাইকুম ${shopName}, আমি একটি অর্ডার/সার্ভিস সম্পর্কে জানতে চাই।`);
    }
  }
  const note = $("customer-contact-note");
  if (note) note.hidden = Boolean(callHref || waNumber);
  const bookingSection = $("customer-booking");
  if (bookingSection) bookingSection.hidden = !waNumber;
  const bookingLink = $("customer-booking-link"); if (bookingLink) bookingLink.hidden = !waNumber;
  const productsIntro = $("customer-products-intro");
  if (productsIntro) productsIntro.textContent = waNumber
    ? "পছন্দের পণ্যে WhatsApp বাটনে চাপ দিলেই অর্ডারের মেসেজ তৈরি হয়ে যাবে।"
    : (callHref
      ? "পছন্দের পণ্যের নিচে কল বাটনে চাপ দিয়ে দোকানে কল করে অর্ডার করুন। এই দোকানের WhatsApp নম্বর এখনো দেওয়া হয়নি।"
      : "দোকানের যোগাযোগের নম্বর এখনো দেওয়া হয়নি, তাই এই পেজ থেকে এখন অর্ডার করা যাবে না।");
  const faqOrder = $("customer-faq-order"), faqService = $("customer-faq-service");
  const faqBanking = $("customer-faq-banking"), faqPrice = $("customer-faq-price");
  if (faqBanking) faqBanking.textContent = waNumber
    ? "ক্যাশ ইন, ক্যাশ আউট, টাকা পাঠানো, পেমেন্ট ও বিল পরিশোধ — এই সার্ভিসগুলো দোকানে পাওয়া যায়। চার্জ ও সীমা জানতে কল বা WhatsApp করুন।"
    : (callHref
      ? "ক্যাশ ইন, ক্যাশ আউট, টাকা পাঠানো, পেমেন্ট ও বিল পরিশোধ — এই সার্ভিসগুলো দোকানে পাওয়া যায়। চার্জ ও সীমা জানতে কল করুন।"
      : "ক্যাশ ইন, ক্যাশ আউট, টাকা পাঠানো, পেমেন্ট ও বিল পরিশোধ — এই সার্ভিসগুলো দোকানে পাওয়া যায়। চার্জ ও সীমা দোকানে এসে জেনে নিন; এই পেজে যোগাযোগের নম্বর দেওয়া হয়নি।");
  if (faqPrice) faqPrice.textContent = waNumber
    ? "সাইজ ও পরিমাণ অনুযায়ী দাম বদলায়, তাই নির্দিষ্ট দাম এখানে দেওয়া হয়নি। WhatsApp-এ ছবি পাঠিয়ে বা কল করে দাম জেনে নিন।"
    : (callHref
      ? "সাইজ ও পরিমাণ অনুযায়ী দাম বদলায়, তাই নির্দিষ্ট দাম এখানে দেওয়া হয়নি। কল করে দাম জেনে নিন।"
      : "সাইজ ও পরিমাণ অনুযায়ী দাম বদলায়, তাই নির্দিষ্ট দাম এখানে দেওয়া হয়নি। দোকানে এসে দাম জেনে নিন; এই পেজে যোগাযোগের নম্বর দেওয়া হয়নি।");
  if (faqOrder) faqOrder.textContent = waNumber
    ? "পণ্যের নিচে WhatsApp বাটনে চাপ দিন, অথবা ওপরের অর্ডার/বুকিং ফর্মটি পূরণ করুন। WhatsApp-এ মেসেজ তৈরি হয়ে যাবে — পাঠালেই দোকানে অর্ডার পৌঁছে যাবে। চাইলে সরাসরি কলও করতে পারেন।"
    : (callHref
      ? "অর্ডার করতে ওপরের কল বাটনে চাপ দিয়ে দোকানে কল করুন। এই দোকানের WhatsApp নম্বর এখনো দেওয়া হয়নি, তাই অনলাইন অর্ডার ফর্ম চালু নেই।"
      : "এই দোকানের যোগাযোগের নম্বর এখনো দেওয়া হয়নি, তাই এখন অনলাইনে অর্ডার করা যাবে না। দোকানদার নম্বর যোগ করলে এখান থেকে অর্ডার করা যাবে।");
  if (faqService) faqService.textContent = waNumber
    ? "অর্ডার/বুকিং ফর্মে কম্পিউটার সার্ভিস বেছে নিয়ে সমস্যাটি লিখে পাঠান, অথবা সরাসরি দোকানে নিয়ে আসুন। কাজ শুরুর আগে দাম জানিয়ে দেওয়া হবে।"
    : (callHref
      ? "কল করে সমস্যাটি জানান, অথবা সরাসরি দোকানে নিয়ে আসুন। কাজ শুরুর আগে দাম জানিয়ে দেওয়া হবে।"
      : "সরাসরি দোকানে নিয়ে আসুন। এই পেজে যোগাযোগের নম্বর এখনো দেওয়া হয়নি। কাজ শুরুর আগে দাম জানিয়ে দেওয়া হবে।");
  renderCustomerServices(customerProfile);
  renderCustomerProducts(customerProductsCache, customerProfile);
  const infoSection = $("customer-shop-info");
  const address = String(customerProfile.businessAddress || "").trim();
  const hours = publicHours;
  const phone = String(customerProfile.businessPhone || "").trim();
  const facebook = CH ? CH.sanitizeFacebookUrl(customerProfile.facebookUrl || "") : "";
  const mapHref = CH ? CH.mapSearchLink(address, shopName) : "";
  const setInfo = (id, value) => {
    const el = $(id);
    if (!el) return;
    el.hidden = !value;
    const span = el.querySelector("span");
    if (span) span.textContent = value || "";
  };
  setInfo("customer-info-address", address);
  setInfo("customer-info-hours", hours ? "খোলার সময়: " + hours : "");
  setInfo("customer-info-phone", phone ? "মোবাইল: " + phone : "");
  const mapBtn = $("customer-map-btn");
  if (mapBtn) { mapBtn.hidden = !mapHref; if (mapHref) mapBtn.href = mapHref; }
  const fbBtn = $("customer-facebook-btn");
  if (fbBtn) { fbBtn.hidden = !facebook; if (facebook) fbBtn.href = facebook; }
  if (infoSection) infoSection.hidden = !(address || hours || phone || facebook);
}
async function fetchPublicShopProfiles() {
  const profiles = [];
  try {
    const wsDocs = await fetchWorkspaceDocs("publicShopProfiles", "?public=1").catch(() => []);
    (wsDocs || []).forEach(d => { if (d && (d.ownerUid || d.id)) profiles.push({ ownerUid: d.ownerUid || d.id, ...d }); });
  } catch {}
  if (db && fbGetDocs && fbCollection) {
    try {
      const snapshot = await fbGetDocs(fbCollection(db, "publicShopProfiles"));
      snapshot.docs.forEach(item => profiles.push({ ownerUid: item.id, ...item.data() }));
    } catch {}
  }
  const byKey = new Map();
  profiles.forEach(p => { const k = p.publicShopId || p.ownerUid; if (k) byKey.set(k, p); });
  return [...byKey.values()];
}
async function fetchCustomerProducts(ownerUid) {
  const merged = new Map();
  try {
    const wsDocs = await fetchWorkspaceDocs("onlineProducts", "?district=all").catch(() => []);
    (wsDocs || []).forEach(p => { if (p && p.id) merged.set(p.id, p); });
  } catch {}
  if (db && fbGetDocs && fbCollection) {
    try {
      const snapshot = await fbGetDocs(fbCollection(db, "onlineProducts"));
      snapshot.docs.forEach(item => merged.set(item.id, { id: item.id, ...item.data() }));
    } catch {}
  }
  let products = [...merged.values()];
  if (ownerUid) products = products.filter(p => p.ownerUid === ownerUid || p.publicShopId === ownerUid);
  return products;
}
async function loadCustomerPage() {
  const preview = (typeof window !== "undefined" && window.__SERA_CUSTOMER_PREVIEW__) || null;
  if (preview && preview.profile) {
    renderCustomerPage(preview.profile, Array.isArray(preview.products) ? preview.products : []);
    const previewScreen=$("customer-screen"); if(previewScreen)previewScreen.classList.remove("is-loading");
    return;
  }
  const screen=$("customer-screen"); if(screen)screen.classList.add("is-loading");
  renderCustomerPage({}, []);
  const status = $("customer-products-status");
  if (status) status.textContent = "দোকানের তথ্য লোড হচ্ছে...";
  const grid=$("customer-products-grid"); if(grid&&typeof renderSkeletonCards==="function")renderSkeletonCards(grid,4,true);
  try { await Promise.race([firebaseInitPromise,new Promise(r=>setTimeout(r,2500))]); } catch {}
  const shopUid = customerShopUidParam();
  let profile = null;
  if (currentUser && (!shopUid || shopUid === currentUser.uid)) {
    profile = profileFromSettingsInputs();
    if (!profile.businessName && !profile.businessPhone && !profile.businessWhatsapp) profile = null;
  }
  if (!profile) {
    const profiles = await fetchPublicShopProfiles();
    if (shopUid) profile = profiles.find(p => p.publicShopId === shopUid || p.ownerUid === shopUid) || null;
    else if (currentUser) profile = profiles.find(p => p.ownerUid === currentUser.uid) || null;
    else {
      // Bare /customer must not guess a tenant: a sole/enabled shop is
      // still another tenant's contact + catalogue. Guests need the
      // shop-specific ?shop=<uid> link; signed-in owners see their own.
      profile = null;
    }
  }
  if (!profile && currentUser) profile = profileFromSettingsInputs();
  const ownerUid = profile?.ownerUid || shopUid || "";
  const products = ownerUid ? await fetchCustomerProducts(ownerUid) : [];
  renderCustomerPage(profile || {}, products);
  if(screen)screen.classList.remove("is-loading");
}
function showCustomerBookingError(field, message) {
  const el = $("customer-booking-" + field + "-error");
  if (el) { el.textContent = message || ""; el.hidden = !message; }
}
$("customer-booking-form")?.addEventListener("submit", e => {
  e.preventDefault();
  if (!CH) return;
  const booking = {
    name: $("customer-booking-name")?.value || "",
    phone: $("customer-booking-phone")?.value || "",
    service: $("customer-booking-service")?.value || "",
    details: $("customer-booking-details")?.value || ""
  };
  const result = CH.validateBooking(booking);
  showCustomerBookingError("name", result.errors.name);
  showCustomerBookingError("phone", result.errors.phone);
  showCustomerBookingError("service", result.errors.service);
  const general = $("customer-booking-error");
  const waNumber = customerWhatsAppNumber(customerProfile);
  if (!result.ok) {
    if (general) { general.textContent = "অনুগ্রহ করে লাল লেখা ঘরগুলো ঠিক করুন।"; general.hidden = false; }
    return;
  }
  if (!waNumber) {
    if (general) { general.textContent = "দোকানের WhatsApp নম্বর এখনো দেওয়া হয়নি। অনুগ্রহ করে দোকানে কল করুন বা পরে আবার চেষ্টা করুন।"; general.hidden = false; }
    return;
  }
  if (general) general.hidden = true;
  const shopName = String(customerProfile?.businessName || "").trim() || "সেরা বিজনেস হাব";
  const link = CH.buildWhatsAppLink(waNumber, CH.bookingMessage(shopName, booking));
  window.open(link, "_blank", "noopener,noreferrer");
});
$("customer-page-copy-btn")?.addEventListener("click", async () => {
  const input = $("customer-page-link");
  if (!input?.value) { showToast("আগে লগইন করে সেটিং সেভ করুন।", "warning"); return; }
  try { await navigator.clipboard.writeText(input.value); showToast("কাস্টমার পেজের লিংক কপি হয়েছে!", "success"); }
  catch { input.select(); document.execCommand("copy"); showToast("কপি হয়েছে!", "success"); }
});
if (typeof window !== "undefined") {
  window.SeraCustomerPage = { render: renderCustomerPage, load: loadCustomerPage, isCustomerMode };
}

function updateBarcodeInventoryResult(code){
 const product=findInventoryProduct(code),status=$("barcode-inventory-status"),result=$("barcode-inventory-product"),image=$("barcode-local-image"),editBtn=$("barcode-local-edit-btn");
 status.hidden=false;result.hidden=!product;
 if(!product){status.textContent=t("barcodeNotInInventory");image.removeAttribute("src");image.hidden=true;if(editBtn){editBtn.hidden=true;editBtn.dataset.id=""}return}
 status.textContent=t("barcodeLocalFound");
 $("barcode-local-name").textContent=product.name||"";
 $("barcode-local-meta").textContent=[product.category,`${product.stock??0} ${t("stock")}`].filter(Boolean).join(" · ");
 const price=Number(product.sellPrice);
 $("barcode-local-price").textContent="৳"+(Number.isFinite(price)?price.toLocaleString(language==="en"?"en-US":"bn-BD"):"0");
 image.alt=product.name||"";
 const safeBarcodeImg=sanitizeImageUrl(product.img);
 image.hidden=!safeBarcodeImg;
 if(safeBarcodeImg)image.src=safeBarcodeImg;else image.removeAttribute("src");
 if(editBtn){editBtn.hidden=false;editBtn.dataset.id=product.id||""}
}
function googleBarcodeUrl(code,type){
 const query=encodeURIComponent(type==="price"?`${code} price`:code);
 if(type==="images")return`https://www.google.com/search?tbm=isch&q=${query}`;
 if(type==="shopping")return`https://www.google.com/search?tbm=shop&q=${query}`;
 return`https://www.google.com/search?q=${query}`;
}
let zxingReader=null,barcodeLookupRequest=0,lastOnlineBarcodeItem=null;
function showProductPhotoSearch(value){
 const code=normalizeBarcode(value)||value.trim();if(!code)return false;
 lastScannedBarcode=code;
 productPhotoInput.value=code;
 $("product-photo-result-code").textContent=code;
 $("product-google-images-link").href=googleBarcodeUrl(code,"images");
 $("product-google-details-link").href=googleBarcodeUrl(code,"details");
 const product=findInventoryProduct(code),localResult=$("product-local-photo"),image=$("product-local-image"),editBtn=$("product-local-edit-btn");
 localResult.hidden=!product;
 if(product){
  $("product-local-name").textContent=product.name||"";
  $("product-local-meta").textContent=[product.category,`৳${product.sellPrice??0}`].filter(Boolean).join(" · ");
  image.alt=product.name||"";
  const safeInvImg=sanitizeImageUrl(product.img);
  image.hidden=!safeInvImg;
  if(safeInvImg)image.src=safeInvImg;else image.removeAttribute("src");
  if(editBtn){editBtn.hidden=false;editBtn.dataset.id=product.id||""}
 }else{
  image.removeAttribute("src");
  if(editBtn){editBtn.hidden=true;editBtn.dataset.id=""}
 }
 $("product-photo-results").hidden=false;
 return true;
}
async function lookupOnlineBarcode(code){
 const status=$("barcode-online-status"),box=$("barcode-online-product"),img=$("barcode-online-image");
 const nameEl=$("barcode-online-name"),metaEl=$("barcode-online-meta"),priceEl=$("barcode-online-price");
 const offersEl=$("barcode-online-offers"),addBtn=$("barcode-add-product-btn");
 if(!status||!box)return;
 const reqId=++barcodeLookupRequest;
 lastOnlineBarcodeItem=null;
 status.hidden=false;
 status.textContent=t("onlineSearching");
 box.hidden=true;
 img.hidden=true;
 img.removeAttribute("src");
 priceEl.hidden=true;
 offersEl.replaceChildren();
 addBtn.hidden=true;
 try{
  const res=await fetch("/api/barcode/"+encodeURIComponent(code));
  const data=await res.json().catch(()=>({}));
  if(reqId!==barcodeLookupRequest)return;
  if(!res.ok||!data.found){
   status.textContent=res.ok?t("onlineProductNotFound"):(data.error||t("barcodeInvalid"));
   return;
  }
  status.textContent=t("onlineProductFound")+(data.source?` (${data.source})`:"");
  nameEl.textContent=data.title||code;
  metaEl.textContent=[data.brand,data.category,data.quantity].filter(Boolean).join(" · ");
  const safeOnlineBarcodeImg=sanitizeImageUrl(data.image);
  if(safeOnlineBarcodeImg){img.src=safeOnlineBarcodeImg;img.alt=data.title||code;img.hidden=false}
  const hasPrice=data.lowestPrice!==null||data.highestPrice!==null;
  if(hasPrice){
   const cur=data.currency==="BDT"?"৳":`${data.currency||"USD"} `;
   const low=data.lowestPrice!==null?`${cur}${data.lowestPrice}`:"";
   const high=data.highestPrice!==null&&data.highestPrice!==data.lowestPrice?` – ${cur}${data.highestPrice}`:"";
   priceEl.textContent=`${t("onlinePriceRange")}: ${low}${high}`;
   priceEl.hidden=false;
  }
  (data.offers||[]).forEach(o=>{
   const label=[o.merchant,o.price!==null?`${o.currency||""} ${o.price}`.trim():""].filter(Boolean).join(" · ");
   if(!label)return;
   const safeLink=sanitizeNavUrl(o.link);
   const el=document.createElement(safeLink?"a":"span");
   el.className="barcode-offer-chip";
   el.textContent=label;
   if(safeLink){el.href=safeLink;el.target="_blank";el.rel="noopener noreferrer"}
   offersEl.appendChild(el);
  });
  lastOnlineBarcodeItem={code,title:data.title||"",category:data.category||""};
  addBtn.hidden=Boolean(findInventoryProduct(code));
  box.hidden=false;
 }catch{
  if(reqId!==barcodeLookupRequest)return;
  status.textContent=t("onlineProductNotFound");
 }
}
function showBarcodeSearch(value,fromCamera=false){
 const code=normalizeBarcode(value)||value.trim();if(!code)return false;
 lastScannedBarcode=code;
 barcodePriceInput.value=code;
 $("barcode-price-result-code").textContent=code;
 $("barcode-google-price-link").href=googleBarcodeUrl(code,"price");
 $("barcode-google-shopping-link").href=googleBarcodeUrl(code,"shopping");
 $("barcode-google-images-link").href=googleBarcodeUrl(code,"images");
 $("barcode-price-results").hidden=false;
 updateBarcodeInventoryResult(code);
 if(fromCamera)barcodeCameraStatus.textContent=t("cameraResult");
 showProductPhotoSearch(code);
 lookupOnlineBarcode(code);
 return true;
}
function stopBarcodeScanner(updateStatus=true){
 barcodeScanning=false;
 if(barcodeFrame!==null)cancelAnimationFrame(barcodeFrame);
 barcodeFrame=null;
 if(zxingReader){try{zxingReader.reset()}catch{} zxingReader=null}
 if(barcodeStream)barcodeStream.getTracks().forEach(track=>track.stop());
 barcodeStream=null;barcodeDetector=null;
 barcodeVideo.srcObject=null;barcodeVideo.hidden=true;
 barcodeStartBtn.hidden=false;barcodeStopBtn.hidden=true;
 if(updateStatus)barcodeCameraStatus.textContent=t("cameraStopped");
}
async function scanBarcodeFrame(){
 if(!barcodeScanning)return;
 if(barcodeVideo.readyState>=2){
  try{
   const detections=await barcodeDetector.detect(barcodeVideo);
   if(!barcodeScanning)return;
   const code=detections.find(result=>result.rawValue)?.rawValue;
   if(code){stopBarcodeScanner(false);showBarcodeSearch(code,true);return}
  }catch(error){
   stopBarcodeScanner(false);barcodeCameraStatus.textContent=t("scanFailed")+error.message;return;
  }
 }
 if(barcodeScanning)barcodeFrame=requestAnimationFrame(scanBarcodeFrame);
}
async function openCameraStream(){
 try{
  return await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:"environment"}}});
 }catch{
  return await navigator.mediaDevices.getUserMedia({audio:false,video:true});
 }
}
let zxingLoadPromise=null;
async function ensureZxing(){
 if(window.ZXing?.BrowserMultiFormatReader)return true;
 if(!zxingLoadPromise)zxingLoadPromise=(async()=>{
  for(const u of ["https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js","https://unpkg.com/@zxing/library@0.21.3/umd/index.min.js"]){
   try{await loadScriptOnce(u);if(window.ZXing?.BrowserMultiFormatReader)return true}catch{}
  }
  return false;
 })();
 const ok=await zxingLoadPromise; if(!ok)zxingLoadPromise=null; return ok;
}
async function startBarcodeScanner(){
 if(!window.isSecureContext){barcodeCameraStatus.textContent=t("cameraSecure");return}
 if(!navigator.mediaDevices?.getUserMedia){barcodeCameraStatus.textContent=t("cameraUnsupported");return}
 barcodeCameraStatus.textContent=t("cameraSearching");
 try{
  let useNative=false;
  if(window.BarcodeDetector?.getSupportedFormats){
   const supportedFormats=await window.BarcodeDetector.getSupportedFormats();
   const formats=supportedFormats.filter(format=>["code_128","code_39","code_93","codabar","ean_13","ean_8","itf","upc_a","upc_e","qr_code"].includes(format));
   if(formats.length){
    barcodeDetector=new window.BarcodeDetector({formats});
    useNative=true;
   }
  }
  if(useNative){
   barcodeStream=await openCameraStream();
   barcodeVideo.srcObject=barcodeStream;barcodeVideo.hidden=false;
   await barcodeVideo.play();
   barcodeScanning=true;barcodeStartBtn.hidden=true;barcodeStopBtn.hidden=false;
   barcodeCameraStatus.textContent=t("cameraSearching");
   scanBarcodeFrame();
   return;
  }
  if(await ensureZxing()){
   barcodeStream=await openCameraStream();
   barcodeVideo.srcObject=barcodeStream;barcodeVideo.hidden=false;
   await barcodeVideo.play();
   barcodeScanning=true;barcodeStartBtn.hidden=true;barcodeStopBtn.hidden=false;
   barcodeCameraStatus.textContent=t("cameraSearching");
   zxingReader=new window.ZXing.BrowserMultiFormatReader();
   zxingReader.decodeFromVideoElement(barcodeVideo,(result)=>{
    if(result&&barcodeScanning){
     const code=result.getText();
     if(code){stopBarcodeScanner(false);showBarcodeSearch(code,true)}
    }
   });
   return;
  }
  barcodeCameraStatus.textContent=t("cameraUnsupported");
 }catch(error){
  stopBarcodeScanner(false);
  barcodeCameraStatus.textContent=error.name==="NotAllowedError"||error.name==="SecurityError"
   ?t("cameraPermission")
   :error.name==="NotFoundError"?t("cameraNotFound"):t("cameraError")+error.message;
 }
}
async function scanBarcodeFromFile(file){
 if(!file)return;
 barcodeCameraStatus.textContent=t("imageScanning");
 const url=URL.createObjectURL(file);
 try{
  const img=new Image();
  img.src=url;
  await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject});
  let code="";
  if(window.BarcodeDetector){
   try{
    const detector=new window.BarcodeDetector();
    const detections=await detector.detect(img);
    code=detections.find(r=>r.rawValue)?.rawValue||"";
   }catch{}
  }
  if(!code&&await ensureZxing()){
   try{
    const reader=new window.ZXing.BrowserMultiFormatReader();
    const result=await reader.decodeFromImageElement(img);
    code=result?.getText()||"";
   }catch{}
  }
  if(code){showBarcodeSearch(code,true)}
  else{barcodeCameraStatus.textContent=t("imageScanFailed")}
 }catch{
  barcodeCameraStatus.textContent=t("imageScanFailed");
 }finally{
  URL.revokeObjectURL(url);
  if($("barcode-image-input"))$("barcode-image-input").value="";
 }
}
$("barcode-image-btn")?.addEventListener("click",()=>$("barcode-image-input")?.click());
$("barcode-image-input")?.addEventListener("change",e=>scanBarcodeFromFile(e.target.files?.[0]));
$("barcode-add-product-btn")?.addEventListener("click",()=>{
 if(!requireLogin())return;
 openProductModal();
 if(lastOnlineBarcodeItem){
  if($("p-name"))$("p-name").value=lastOnlineBarcodeItem.title||"";
  if($("p-category"))$("p-category").value=lastOnlineBarcodeItem.category||"";
  if($("p-barcode"))$("p-barcode").value=lastOnlineBarcodeItem.code||"";
 }
});
barcodeStartBtn.addEventListener("click",startBarcodeScanner);
barcodeStopBtn.addEventListener("click",()=>stopBarcodeScanner());
barcodePriceForm.addEventListener("submit",event=>{event.preventDefault();showBarcodeSearch(barcodePriceInput.value,false)});
productPhotoForm.addEventListener("submit",event=>{event.preventDefault();showProductPhotoSearch(productPhotoInput.value)});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&barcodeScanning)stopBarcodeScanner()});
window.addEventListener("pagehide",()=>stopBarcodeScanner(false));
let language=localStorage.getItem("sera-language")==="en"?"en":"bn";
let authInitialSettled=false,lastAuthKey="__unset__",restoreWorkspacePromise=null,initialDataReady=Promise.resolve(),resolveInitialData=null;
let currentEntryStage="booting";
let currentShopType="";
let dbShopTypeLoaded="";
let entryResolveSeq=0;
let isAdminAuthorized=false;
let adminAccessReady=Promise.resolve(false);
let googleAliasSyncReady=Promise.resolve();
let pendingMfaChallenge=null;
let snapshotMirrorTimer=null;
const PAGE_NAV_ORDER=["dashboard","products","electronics","studio-hub","computer","school","print","bkash","nagad","due","online-products","barcode","product-photos","cloud","ai-agent","admin","settings","help"];
const GROCERY_ALLOWED_PAGES=new Set(["dashboard","products","electronics","bkash","nagad","due","online-products","barcode","product-photos","ai-agent","settings","help"]);
const STUDIO_ALLOWED_PAGES=new Set(PAGE_NAV_ORDER);
function isAdminMenuVisible(){
 return Boolean(currentUser&&!currentUser.workspaceAuth&&currentUser.emailVerified!==false&&isAdminAuthorized);
}
function isPageAllowedInShop(page,shopType=currentShopType){
 if(page==="admin")return isAdminMenuVisible();
 if(shopType==="grocery")return GROCERY_ALLOWED_PAGES.has(page);
 return STUDIO_ALLOWED_PAGES.has(page);
}
let activePageId="";
let pageEnterTimer=null;
let pageLeaveTimer=null;
const DESIGN_STYLE_ORDER=["liquid-glass","glassmorphism","claymorphism","neumorphism","brutalism","bento-grid","skeuomorphism","spatial-ui"];
const DESIGN_STYLE_BASE={glassmorphism:"glass",claymorphism:"light",neumorphism:"light",brutalism:"light","bento-grid":"glass",skeuomorphism:"night","liquid-glass":"glass","spatial-ui":"glass"};
function normalizeDesignStyle(value){
 return window.SeraDesignTheme?.normalize?.(value)||DESIGN_STYLE_ORDER.find(id=>id===value)||({glass:"liquid-glass",light:"neumorphism",dark:"spatial-ui",night:"skeuomorphism"})[value]||null;
}
let theme=normalizeDesignStyle(localStorage.getItem("sera-design-style-v1"))||normalizeDesignStyle(localStorage.getItem("sera-theme"))||"liquid-glass";
function t(key){return translations[language][key]||translations.bn[key]||key}
function renderDistrictOptions(){
 ["online-publish-district","online-district-filter"].forEach(id=>{
  const select=$(id);if(!select)return;
  const currentVal=select.value||(id==="online-publish-district"?(onlineDistrict||"all"):"all");
  select.innerHTML=fullBangladeshDistricts.map(district=>`<option value="${district.value}">${escapeHtml(district[language])}</option>`).join("");
  select.value=fullBangladeshDistricts.some(d=>d.value===currentVal)?currentVal:"all";
 });
}
function applyTheme(){
 theme=normalizeDesignStyle(theme)||"liquid-glass";
 if(window.SeraDesignTheme)window.SeraDesignTheme.set(theme,{silent:true});
 else{document.documentElement.dataset.designStyle=theme;document.body.dataset.designStyle=theme;document.body.dataset.theme=DESIGN_STYLE_BASE[theme]||"glass";}
 if($("theme-select"))$("theme-select").value=theme;
 const themeLabel=$("mobile-drawer-theme-label");
 if(themeLabel)themeLabel.textContent=(window.SeraDesignTheme?.styles||[]).find(style=>style.id===theme)?.name||theme;
}
window.addEventListener("sera-design-style",event=>{
 const next=normalizeDesignStyle(event.detail?.style);
 if(next&&next!==theme){theme=next;applyTheme();}
});
function applyLanguage(){
 document.documentElement.lang=language;document.documentElement.dataset.language=language;delete document.documentElement.dataset.languagePending;
 document.title=t("appTitle");
 document.querySelectorAll("[data-i18n]").forEach(node=>{const key=node.dataset.i18n;if(translations[language][key])node.textContent=t(key)});
 document.querySelectorAll("[data-i18n-placeholder]").forEach(node=>{node.placeholder=t(node.dataset.i18nPlaceholder)});
 renderDistrictOptions();
 const businessDate=$("business-date");
 if(businessDate)businessDate.textContent=new Intl.DateTimeFormat(language==="en"?"en-GB":"bn-BD",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"Asia/Dhaka"}).format(new Date());
 const selector=$("language-select");if(selector)selector.value=language;
 if($("settings-status")?.textContent)$("settings-status").textContent=t(settingsStatusKey);
 if(deleteAllStatusKey&&$("delete-all-data-status"))$("delete-all-data-status").textContent=t(deleteAllStatusKey);
 if(tableBody){
  if(currentUser)renderDashboardTable(productsData);
  else tableBody.innerHTML=`<tr><td colspan="7" class="center">${t("loginToView")}</td></tr>`;
 }
 renderSalesSummary(salesData);updateSellModalWalletInfo();renderWalletVerificationState();
 renderProductPages();renderSalesHistory(salesData);renderCachedModules();updateComputerPrice();
 applySiteBanner();renderAdminBusinessStats();
 if(adminOverviewCache)renderAdminOverview(adminOverviewCache);
 renderSubscriptionUi();
 if(!jarvisHistory.length)renderJarvisMessages();
 if(jarvisInitialized){renderJarvisMemory();updateJarvisLiveBar();}
 syncAllMobileTables();
 if(typeof currentShopType==="string"&&currentShopType)applyShopModeUi(currentShopType);
 if(typeof renderDashboardInsights==="function")renderDashboardInsights();
 if(typeof updateHeroClock==="function")updateHeroClock();
 if(typeof renderAdminCosmicDashboard==="function")renderAdminCosmicDashboard(adminOverviewCache);
 if(typeof renderHelpCenter==="function")renderHelpCenter();
 window.SeraJarvisHud?.syncLanguage?.(language);
}

// ── Global Search Reset, Sales History Reverse & Record Edit Actions ────────
document.addEventListener("click",e=>{
 if(e.target.closest(".clear-global-search-btn")){
  const si=$("search-input");
  if(si)si.value="";
  applyGlobalSearch("");
  return;
 }
 const revBtn=e.target.closest(".sales-reverse-btn");
 if(revBtn&&revBtn.dataset.saleId){
  reverseProductSale(revBtn.dataset.saleId);
  return;
 }
 const editBtn=e.target.closest(".record-edit-btn");
 if(editBtn&&editBtn.dataset.editColl&&editBtn.dataset.editId){
  openRecordEditModal(editBtn.dataset.editColl,editBtn.dataset.editId);
 }
});

// ── Real JSON Data Backup & Restore Modal ───────────────────────────────────
function getBackupCollectionsMap(){
 return {
  products:Array.isArray(productsData)?productsData:[],
  sales:Array.isArray(salesData)?salesData:[],
  dueLedger:Array.isArray(moduleData.due)?moduleData.due:[],
  bkashTransactions:Array.isArray(moduleData.bkash)?moduleData.bkash:[],
  nagadTransactions:Array.isArray(moduleData.nagad)?moduleData.nagad:[],
  computerServices:Array.isArray(moduleData.computerServices)?moduleData.computerServices:[],
  schoolStudents:Array.isArray(moduleData.schoolStudents)?moduleData.schoolStudents:[],
  schoolFormQuestions:Array.isArray(moduleData.schoolQuestions)?moduleData.schoolQuestions:[],
  printOrders:Array.isArray(moduleData.printOrders)?moduleData.printOrders:[]
 };
}
function formatBackupCountsText(map){
 const labels={
  products:language==="en"?"Products":"পণ্য",
  sales:language==="en"?"Sales":"বিক্রি",
  dueLedger:language==="en"?"Due Entries":"বাকি এন্ট্রি",
  bkashTransactions:language==="en"?"bKash":"বিকাশ",
  nagadTransactions:language==="en"?"Nagad":"নগদ",
  computerServices:language==="en"?"Computer":"কম্পিউটার",
  schoolStudents:language==="en"?"Students":"শিক্ষার্থী",
  schoolFormQuestions:language==="en"?"Questions":"প্রশ্ন",
  printOrders:language==="en"?"Print Orders":"প্রিন্ট অর্ডার"
 };
 return Object.entries(labels).map(([k,lbl])=>`${lbl}: ${Array.isArray(map[k])?map[k].length:0}`).join(" · ");
}
function openDataBackupModal(){
 if(!requireLogin())return;
 const m=$("data-backup-modal");if(!m)return;
 const box=$("backup-summary-box");
 const msg=$("backup-status-msg");
 if(box)box.textContent=formatBackupCountsText(getBackupCollectionsMap());
 if(msg){msg.textContent="";msg.style.color="";}
 const fi=$("backup-restore-file-input");if(fi)fi.value="";
 m.style.display="flex";
}
function closeDataBackupModal(){const m=$("data-backup-modal");if(m)m.style.display="none";}
$("data-backup-close-x")?.addEventListener("click",closeDataBackupModal);
$("top-cloud-btn")?.addEventListener("click",()=>openDataBackupModal());
window.addEventListener("click",e=>{if(e.target===$("data-backup-modal"))closeDataBackupModal();});
$("backup-open-cloud-btn")?.addEventListener("click",()=>{
 closeDataBackupModal();
 if(isPageAllowedInShop("cloud",currentShopType||"studio"))showPage("cloud");
 else showPage("settings");
});
$("backup-download-json-btn")?.addEventListener("click",()=>{
 if(!requireLogin())return;
 const collections=getBackupCollectionsMap();
 const payload={
  app:"Sera Business Hub",
  version:1,
  exportedAt:new Date().toISOString(),
  uid:currentUser?.uid||"",
  collections
 };
 const fileName=`sera-business-backup-${new Date().toISOString().slice(0,10)}.json`;
 const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json;charset=utf-8;"});
 const url=URL.createObjectURL(blob);
 const a=document.createElement("a");
 a.href=url;
 a.download=fileName;
 a.style.display="none";
 document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),4000);
 const total=Object.values(collections).reduce((s,arr)=>s+(Array.isArray(arr)?arr.length:0),0);
 const statusTxt=language==="en"
  ?`Backup downloaded: ${fileName} (${total} records).`
  :`ব্যাকআপ ডাউনলোড হয়েছে: ${fileName} (${total}টি রেকর্ড)।`;
 const msg=$("backup-status-msg");
 if(msg){msg.style.color="#15803d";msg.textContent=statusTxt;}
 showToast(statusTxt,"success",4500);
});
$("backup-restore-file-input")?.addEventListener("change",async e=>{
 const file=e.target.files?.[0];
 e.target.value="";
 if(!file||!requireLogin())return;
 const msg=$("backup-status-msg");
 if(msg){msg.style.color="";msg.textContent="";}
 try{
  if(!/\.json$/i.test(file.name||"")&&file.type&&!/json/i.test(file.type)){
   throw new Error(language==="en"?"Please select a valid .json backup file.":"সঠিক .json ব্যাকআপ ফাইল নির্বাচন করুন।");
  }
  const raw=await file.text();
  let parsed;
  try{
   parsed=JSON.parse(raw);
  }catch{
   throw new Error(language==="en"?"Invalid JSON file. Nothing was changed.":"অবৈধ ব্যাকআপ ফাইল (JSON পড়া যায়নি)। কোনো ডাটা পরিবর্তন হয়নি।");
  }
  const src=parsed&&typeof parsed==="object"&&!Array.isArray(parsed)&&parsed.collections&&typeof parsed.collections==="object"&&!Array.isArray(parsed.collections)
   ?parsed.collections
   :null;
  if(!src)throw new Error(language==="en"?"Invalid backup structure. Nothing was changed.":"অবৈধ ব্যাকআপ ফাইল ফরম্যাট (সঠিক collections ডাটা নেই)। কোনো ডাটা পরিবর্তন হয়নি।");
  const allowedColls=["products","sales","dueLedger","bkashTransactions","nagadTransactions","computerServices","schoolStudents","schoolFormQuestions","printOrders"];
  const collLabels={
   products:"পণ্য",sales:"বিক্রি",dueLedger:"বাকি খাতা",bkashTransactions:"বিকাশ",
   nagadTransactions:"নগদ",computerServices:"কম্পিউটার সার্ভিস",schoolStudents:"স্কুল শিক্ষার্থী",
   schoolFormQuestions:"স্কুল প্রশ্ন",printOrders:"কার্ড/ফটো প্রিন্ট"
  };
  const summaryLines=[];
  let totalToRestore=0;
  allowedColls.forEach(c=>{
   if(!(c in src))return;
   if(!Array.isArray(src[c])){
    throw new Error(language==="en"?`Invalid "${c}" list in backup file.`:"ব্যাকআপ ফাইলের ডাটা তালিকা সঠিক নয়। কোনো ডাটা পরিবর্তন হয়নি।");
   }
   const arr=src[c].filter(x=>x&&typeof x==="object"&&!Array.isArray(x));
   if(arr.length){
    summaryLines.push(`${language==="en"?c:(collLabels[c]||c)}: ${arr.length}`);
    totalToRestore+=arr.length;
   }
  });
  if(!totalToRestore){
   const emptyErr=language==="en"?"Backup file contains no valid records. Nothing was changed.":"ব্যাকআপ ফাইলে কোনো বৈধ রেকর্ড পাওয়া যায়নি। কোনো ডাটা পরিবর্তন হয়নি।";
   if(msg){msg.style.color="#dc2626";msg.textContent=emptyErr;}
   showToast(emptyErr,"error",4500);
   return;
  }
  const confirmPrompt=language==="en"
   ?`WARNING: Restoring "${file.name}" (${totalToRestore} record(s)) will REPLACE/OVERWRITE existing data with matching IDs. Continue?\n\n${summaryLines.join(", ")}`
   :`সতর্কতা: "${file.name}" ফাইল থেকে ${totalToRestore}টি রেকর্ড রিস্টোর করলে পূর্বের মিলে যাওয়া ডাটা প্রতিস্থাপিত (ওভাররাইট) হবে। আপনি কি নিশ্চিত?\n\n${summaryLines.join(", ")}`;
  if(!(await showConfirmDialog(confirmPrompt,{danger:true}))){
   const cancelTxt=language==="en"?"Restore cancelled. No data was changed.":"রিস্টোর বাতিল করা হয়েছে — কোনো ডাটা পরিবর্তন হয়নি।";
   if(msg){msg.style.color="#64748b";msg.textContent=cancelTxt;}
   showToast(cancelTxt,"info",3000);
   return;
  }
  if(msg){msg.style.color="#2563eb";msg.textContent=language==="en"?"Restoring backup...":"ব্যাকআপ রিস্টোর হচ্ছে...";}
  let restored=0,failed=0;
  for(const coll of allowedColls){
   const arr=Array.isArray(src[coll])?src[coll].filter(x=>x&&typeof x==="object"&&!Array.isArray(x)):[];
   for(const item of arr){
    try{
     const {id,...rest}=item;
     const cleanDoc={...rest,uid:currentUser.uid};
     if(typeof cleanDoc.createdAt!=="string"||!cleanDoc.createdAt){
      cleanDoc.createdAt=cleanDoc.date||new Date().toISOString();
     }
     if(id&&typeof id==="string"&&/^[a-zA-Z0-9_-]{1,128}$/.test(id)){
      await setDoc(doc(db,coll,id),cleanDoc);
     }else{
      await addDoc(collection(db,coll),cleanDoc);
     }
     restored++;
    }catch{failed++;}
   }
  }
  const box=$("backup-summary-box");
  if(box)box.textContent=formatBackupCountsText(getBackupCollectionsMap());
  const statusText=failed
   ?(language==="en"?`Restored ${restored} record(s), ${failed} failed.`:`${restored}টি রেকর্ড রিস্টোর হয়েছে, ${failed}টি ব্যর্থ।`)
   :(language==="en"?`Successfully restored ${restored} record(s).`:`সফলভাবে ${restored}টি রেকর্ড রিস্টোর হয়েছে।`);
  if(msg){msg.style.color=failed?"#b45309":"#15803d";msg.textContent=statusText;}
  showToast(statusText,failed?"warning":"success",4000);
 }catch(err){
  const errTxt=(language==="en"?"Invalid backup file: ":"ব্যাকআপ রিস্টোর ব্যর্থ: ")+(err?.message||"Invalid file");
  if(msg){msg.style.color="#dc2626";msg.textContent=errTxt;}
  showToast(errTxt,"error",5000);
 }
});

// ── Universal Record Edit Modal (Computer / School / Print / bKash / Nagad) ─
function getRecordArrayByColl(coll){
 if(coll==="computerServices")return moduleData.computerServices||[];
 if(coll==="schoolStudents")return moduleData.schoolStudents||[];
 if(coll==="printOrders")return moduleData.printOrders||[];
 if(coll==="bkashTransactions")return moduleData.bkash||[];
 if(coll==="nagadTransactions")return moduleData.nagad||[];
 return [];
}
function buildRecordEditFieldDefs(coll){
 if(coll==="computerServices")return [
  {key:"name",label:t("name"),type:"text",required:true},
  {key:"details",label:t("details"),type:"text"},
  {key:"type",label:t("printType"),type:"select",options:[["","—"],["color",t("color")],["bw",t("bw")],["non",t("non")]]},
  {key:"qty",label:t("orderQuantity"),type:"number",step:"1",min:"0"},
  {key:"price",label:t("price"),type:"number",step:"0.01",min:"0",required:true},
  {key:"advance",label:t("advanceAmount"),type:"number",step:"0.01",min:"0"},
  {key:"status",label:t("orderStatus"),type:"select",options:[["pending",t("statusPending")],["done",t("statusDone")],["delivered",t("statusDelivered")]]},
  {key:"paymentMethod",label:t("paymentMethod"),type:"select",options:[["cash",t("payCash")],["bkash",t("payBkash")],["nagad",t("payNagad")],["due",t("payDue")]]}
 ];
 if(coll==="schoolStudents")return [
  {key:"schoolName",label:t("schoolName"),type:"text",required:true},
  {key:"name",label:t("studentName"),type:"text",required:true},
  {key:"phone",label:t("phone"),type:"text"},
  {key:"className",label:t("class"),type:"text"},
  {key:"fee",label:t("fee"),type:"number",step:"0.01",min:"0"},
  {key:"advance",label:t("advanceAmount"),type:"number",step:"0.01",min:"0"},
  {key:"status",label:t("orderStatus"),type:"select",options:[["pending",t("statusPending")],["done",t("statusDone")],["delivered",t("statusDelivered")]]},
  {key:"paymentMethod",label:t("paymentMethod"),type:"select",options:[["cash",t("payCash")],["bkash",t("payBkash")],["nagad",t("payNagad")],["due",t("payDue")]]}
 ];
 if(coll==="printOrders")return [
  {key:"name",label:t("customerName"),type:"text",required:true},
  {key:"phone",label:t("phone"),type:"text"},
  {key:"type",label:t("orderType"),type:"text"},
  {key:"qty",label:t("orderQuantity"),type:"number",step:"1",min:"0"},
  {key:"price",label:t("price"),type:"number",step:"0.01",min:"0",required:true},
  {key:"advance",label:t("advanceAmount"),type:"number",step:"0.01",min:"0"},
  {key:"status",label:t("orderStatus"),type:"select",options:[["pending",t("statusPending")],["done",t("statusDone")],["delivered",t("statusDelivered")]]},
  {key:"paymentMethod",label:t("paymentMethod"),type:"select",options:[["cash",t("payCash")],["bkash",t("payBkash")],["nagad",t("payNagad")],["due",t("payDue")]]}
 ];
 if(coll==="bkashTransactions"||coll==="nagadTransactions")return [
  {key:"name",label:t("name"),type:"text"},
  {key:"phone",label:t("phone"),type:"text"},
  {key:"type",label:t("type"),type:"select",options:[["cash-in",t("walletCashIn")],["cash-out",t("walletCashOut")],["payment",t("walletPayment")],["send-money",t("walletSendMoney")],["bill-pay",t("walletBillPay")],["float",t("walletBalanceLoad")]]},
  {key:"amount",label:t("amount"),type:"number",step:"0.01",min:"0",required:true},
  {key:"note",label:t("note"),type:"text"}
 ];
 return [];
}
function openRecordEditModal(coll,id){
 if(!requireLogin())return;
 const item=getRecordArrayByColl(coll).find(x=>x.id===id);
 if(!item)return;
 const defs=buildRecordEditFieldDefs(coll);
 if(!defs.length)return;
 $("record-edit-coll").value=coll;
 $("record-edit-id").value=id;
 const wrap=$("record-edit-fields");
 wrap.replaceChildren();
 defs.forEach(def=>{
  const lbl=document.createElement("label");
  lbl.style.cssText="display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:600";
  lbl.textContent=def.label;
  let ctrl;
  if(def.type==="select"){
   ctrl=document.createElement("select");
   ctrl.dataset.fieldKey=def.key;
   def.options.forEach(([val,text])=>{
    const opt=document.createElement("option");
    opt.value=val;opt.textContent=text;
    ctrl.appendChild(opt);
   });
   ctrl.value=String(item[def.key]??def.options[0][0]);
  }else{
   ctrl=document.createElement("input");
   ctrl.type=def.type||"text";
   ctrl.dataset.fieldKey=def.key;
   if(def.step)ctrl.step=def.step;
   if(def.min!==undefined)ctrl.min=def.min;
   if(def.required)ctrl.required=true;
   ctrl.value=item[def.key]??"";
  }
  lbl.appendChild(ctrl);
  wrap.appendChild(lbl);
 });
 const m=$("record-edit-modal");if(m)m.style.display="flex";
}
function closeRecordEditModal(){const m=$("record-edit-modal");if(m)m.style.display="none";}
$("record-edit-close-x")?.addEventListener("click",closeRecordEditModal);
$("record-edit-cancel-btn")?.addEventListener("click",closeRecordEditModal);
window.addEventListener("click",e=>{if(e.target===$("record-edit-modal"))closeRecordEditModal();});
$("record-edit-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 if(!requireLogin())return;
 const coll=$("record-edit-coll")?.value||"";
 const id=$("record-edit-id")?.value||"";
 if(!coll||!id)return;
 const defs=buildRecordEditFieldDefs(coll);
 const patch={};
 document.querySelectorAll("#record-edit-fields [data-field-key]").forEach(ctrl=>{
  const key=ctrl.dataset.fieldKey;
  const def=defs.find(d=>d.key===key);
  if(!def)return;
  if(def.type==="number")patch[key]=Math.max(0,Number(ctrl.value)||0);
  else if(key==="phone")patch[key]=cleanPhone(ctrl.value||"");
  else if(key==="paymentMethod")patch[key]=normalizePaymentMethod(ctrl.value||"cash");
  else patch[key]=String(ctrl.value||"").trim();
 });
 if(["computerServices","printOrders","schoolStudents"].includes(coll)){
  const existingItem=getRecordArrayByColl(coll).find(x=>x.id===id)||{};
  const totalAmt=Number(patch.price??patch.fee??existingItem.price??existingItem.fee)||0;
  const advAmt=Number(patch.advance??existingItem.advance)||0;
  patch.advance=Math.min(Math.max(0,advAmt),Math.max(0,totalAmt));
  patch.dueAmount=Math.max(0,Math.round((totalAmt-patch.advance)*100)/100);
  if(!patch.status)patch.status=existingItem.status||"pending";
 }
 const btn=$("record-edit-save-btn");if(btn)btn.disabled=true;
 try{
  await updateDoc(doc(db,coll,id),patch);
  closeRecordEditModal();
  showToast(language==="en"?"Record updated.":"রেকর্ড আপডেট করা হয়েছে।","success");
 }catch(err){showToast(t("actionFailed")+(err?.message||"Error"),"error",5000);}
 finally{if(btn)btn.disabled=false;}
});
const loginBtn=$("login-btn"),logoutBtn=$("logout-btn"),userProfile=$("user-profile"),userName=$("user-name"),userPhoto=$("user-photo");
const modal=$("modal"),addBtn=$("add-btn"),closeModalBtn=$("close-modal"),form=$("add-product-form"),tableBody=$("product-tbody"),downloadPdfBtn=$("download-pdf-btn");
const productCategoryInput=$("p-category");
const languageSelect=$("language-select");
let presetProductCategory="",editingProductId="",editingKeepImg="",editingClearImg=false;
applyTheme();
try{applyLanguage()}catch(err){console.warn("applyLanguage deferred:",err?.message||err)}
languageSelect?.addEventListener("change",()=>{language=languageSelect.value==="en"?"en":"bn";localStorage.setItem("sera-language",language);applyLanguage()});
$("online-publish-enabled")?.addEventListener("change",e=>{const sel=$("online-publish-district");if(sel){sel.disabled=!e.target.checked;if(!sel.value)sel.value=onlineDistrict||"all";}});
$("online-district-filter")?.addEventListener("change",()=>loadOnlineProducts($("online-district-filter")?.value||"all"));
$("theme-select")?.addEventListener("change",()=>{theme=normalizeDesignStyle($("theme-select").value)||"liquid-glass";applyTheme()});
$("cs-color")?.addEventListener("change",updateComputerPrice);
$("cs-qty")?.addEventListener("input",updateComputerPrice);
$("cs-name")?.addEventListener("change",updateComputerPrice);
updateComputerPrice();
$("school-add-btn")?.addEventListener("click",()=>{
 showPage("school");
 $("school-form")?.scrollIntoView({behavior:"smooth",block:"center"});
 $("school-name")?.focus();
});
$("print-add-btn")?.addEventListener("click",()=>{
 showPage("print");
 $("print-form")?.scrollIntoView({behavior:"smooth",block:"center"});
 $("print-name")?.focus();
});

const DEFAULT_AVATAR_SVG="data:image/svg+xml;utf8,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#4f64e8"/><circle cx="32" cy="24" r="11" fill="#fff"/><path d="M14 54c3-11 12-16 18-16s15 5 18 16" fill="#fff"/></svg>');
let toastTimer=null,authLoginBusy=false,authLoginBusySince=0,lastAuthError=null;
function showToast(msg,tone="info",ms=4200){
 const el=$("app-toast");
 if(!el||!msg)return;
 el.textContent=msg;
 el.className="app-toast"+(tone==="warning"?" is-warning":tone==="error"?" is-error":tone==="success"?" is-success":"");
 el.hidden=false;
 if(toastTimer)clearTimeout(toastTimer);
 toastTimer=setTimeout(()=>{el.hidden=true},ms);
}
window.showAppToast=showToast;
function alert(msg){showToast(String(msg||""),"error",4200)}
let activeDialogResolver=null;
function closeAppDialog(result){
 const m=$("app-dialog-modal");
 if(m)m.style.display="none";
 const resolve=activeDialogResolver;
 activeDialogResolver=null;
 if(resolve)resolve(result);
}
function openAppDialog({title="",message="",promptMode=false,defaultValue="",placeholder="",danger=false}){
 const m=$("app-dialog-modal"),titleEl=$("app-dialog-title"),msgEl=$("app-dialog-message"),inputEl=$("app-dialog-input"),confirmBtn=$("app-dialog-confirm");
 if(!m||!titleEl||!msgEl||!inputEl||!confirmBtn){
  return Promise.resolve(promptMode?null:false);
 }
 if(activeDialogResolver)closeAppDialog(promptMode?null:false);
 return new Promise(resolve=>{
  activeDialogResolver=resolve;
  titleEl.textContent=title||(promptMode?t("dialogPromptTitle"):t("dialogConfirmTitle"));
  msgEl.textContent=String(message||"");
  inputEl.hidden=!promptMode;
  inputEl.required=promptMode;
  inputEl.value=promptMode?String(defaultValue??""):"";
  inputEl.placeholder=placeholder||"";
  confirmBtn.classList.toggle("danger",Boolean(danger));
  confirmBtn.textContent=t("confirmAction");
  m.style.display="flex";
  setTimeout(()=>{if(promptMode)inputEl.focus();else confirmBtn.focus();},20);
 });
}
function showConfirmDialog(message,opts={}){
 return openAppDialog({title:opts.title||t("dialogConfirmTitle"),message,promptMode:false,danger:Boolean(opts.danger)});
}
function showPromptDialog(message,defaultValue="",opts={}){
 return openAppDialog({title:opts.title||t("dialogPromptTitle"),message,promptMode:true,defaultValue,placeholder:opts.placeholder||"",danger:false});
}
$("app-dialog-form")?.addEventListener("submit",e=>{
 e.preventDefault();
 const inputEl=$("app-dialog-input");
 const isPrompt=inputEl&&!inputEl.hidden;
 closeAppDialog(isPrompt?inputEl.value:true);
});
$("app-dialog-cancel")?.addEventListener("click",()=>{
 const inputEl=$("app-dialog-input");
 const isPrompt=inputEl&&!inputEl.hidden;
 closeAppDialog(isPrompt?null:false);
});
$("app-dialog-modal")?.addEventListener("click",e=>{
 if(e.target===$("app-dialog-modal")){
  const inputEl=$("app-dialog-input");
  const isPrompt=inputEl&&!inputEl.hidden;
  closeAppDialog(isPrompt?null:false);
 }
});
document.addEventListener("keydown",e=>{
 if(e.key==="Escape"&&activeDialogResolver){
  const inputEl=$("app-dialog-input");
  const isPrompt=inputEl&&!inputEl.hidden;
  closeAppDialog(isPrompt?null:false);
 }
});
function setGoogleErrorBanner(msg){
 ["entry-google-error-banner","modal-google-error-banner"].forEach(id=>{
  const el=$(id);
  if(!el)return;
  el.hidden=!msg;
  el.textContent=msg||"";
  if(msg)el.scrollIntoView?.({block:"nearest",behavior:"smooth"});
 });
}
function setInlineAuthError(msg,showHelpBtn=true){
 setGoogleErrorBanner(msg||"");
 const box=$("auth-inline-status");
 if(box){
  if(!msg){box.hidden=true;box.replaceChildren();}
  else{
   box.replaceChildren();
   const span=document.createElement("span");
   span.textContent=msg;
   box.appendChild(span);
   if(showHelpBtn){
    const btn=document.createElement("button");
    btn.type="button";
    btn.className="auth-help-trigger";
    btn.textContent=t("viewAuthFix");
    btn.onclick=()=>{if(lastAuthError)openAuthHelpModal(lastAuthError)};
    box.appendChild(btn);
   }
   box.hidden=false;
  }
 }
 const entryErr=$("entry-auth-error"),entryHelp=$("entry-auth-help-btn");
 if(entryErr){entryErr.hidden=!msg;entryErr.textContent=msg||"";}
 if(entryHelp){entryHelp.hidden=!(msg&&showHelpBtn);}
}
// --- App Google-login handoff -------------------------------------------
// The local-first app serves this UI from http://localhost:<port>, where
// Google sign-in cannot run. Tapping Google in the app therefore goes to
// the cloud login page with a PKCE challenge; after sign-in there, a
// one-time code brings the browser back here and is exchanged (with the
// verifier kept in sessionStorage) for the Google ID token.
const APP_LOGIN_CLOUD_ORIGIN="https://sera-business-hub.onrender.com";
const APP_LOGIN_VERIFIER_KEY="sera-app-login-verifier";
function isLocalAppHost(){
 return location.hostname==="localhost"||location.hostname==="127.0.0.1";
}
function parseAppLoginHandoff(){
 try{
  const params=new URLSearchParams(location.search);
  if(params.get("appLogin")!=="1")return null;
  const challenge=String(params.get("challenge")||"").trim();
  if(!/^[a-f0-9]{64}$/i.test(challenge))return null;
  const returnUrl=new URL(String(params.get("return")||""));
  if(returnUrl.protocol!=="http:")return null;
  if(returnUrl.hostname!=="localhost"&&returnUrl.hostname!=="127.0.0.1")return null;
  if(returnUrl.username||returnUrl.password)return null;
  return{challenge:challenge.toLowerCase(),returnUrl};
 }catch{return null}
}
let appLoginHandoff=parseAppLoginHandoff();
let appLoginCompleting=false;
function appLoginText(bn,en){return language==="en"?en:bn}
function showAppLoginNotice(){
 const box=$("app-login-notice");
 if(!box)return;
 box.hidden=!appLoginHandoff;
 const msg=$("app-login-notice-text");
 if(msg&&appLoginHandoff){
  msg.textContent=appLoginText(
   "অ্যাপ থেকে Gmail লগইন: নিচের Google বাটনে লগইন করলেই আবার অ্যাপে ফিরে যাবেন।",
   "Gmail sign-in from the app: sign in with the Google button below and you will return to the app.");
 }
}
function cancelAppLoginHandoff(){
 appLoginHandoff=null;
 try{
  const params=new URLSearchParams(location.search);
  ["appLogin","challenge","return"].forEach(k=>params.delete(k));
  const qs=params.toString();
  history.replaceState(null,"",location.pathname+(qs?"?"+qs:"")+location.hash);
 }catch{}
 showAppLoginNotice();
 if(currentUser){lastAuthKey="__unset__";handleAuthState(currentUser);}
}
async function sha256HexClient(text){
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
 return[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,"0")).join("");
}
async function startAppGoogleLoginHandoff(){
 const msg=appLoginText("Gmail লগইনের জন্য নিরাপদ পেজে যাচ্ছি…","Going to the secure page for Gmail sign-in…");
 setInlineAuthError(msg,false);
 showToast(msg,"info",4000);
 const bytes=new Uint8Array(32);
 crypto.getRandomValues(bytes);
 const verifier=btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
 try{sessionStorage.setItem(APP_LOGIN_VERIFIER_KEY,verifier)}catch{}
 const challenge=await sha256HexClient(verifier);
 const returnUrl=`http://${location.host}/login`;
 const target=`${APP_LOGIN_CLOUD_ORIGIN}/login?appLogin=1&challenge=${challenge}&return=${encodeURIComponent(returnUrl)}`;
 location.assign(target);
}
async function completeAppLoginHandoff(googleIdToken){
 if(!appLoginHandoff||appLoginCompleting||!googleIdToken)return false;
 appLoginCompleting=true;
 const failMsg=appLoginText(
  "Gmail লগইন সম্পন্ন করা যায়নি। আবার চেষ্টা করুন, অথবা ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।",
  "Gmail sign-in could not be completed. Please try again, or sign in with email and password.");
 try{
  setInlineAuthError(appLoginText("লগইন হয়েছে, অ্যাপে ফিরে যাচ্ছি…","Signed in, returning to the app…"),false);
  const bearer=await auth?.currentUser?.getIdToken();
  if(!bearer)throw new Error("no-session");
  const res=await fetch("/api/auth/app-code",{
   method:"POST",
   headers:{"content-type":"application/json",authorization:"Bearer "+bearer},
   body:JSON.stringify({challenge:appLoginHandoff.challenge,googleIdToken})
  });
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data?.code)throw new Error("app-code-failed");
  const back=new URL(appLoginHandoff.returnUrl.href);
  back.searchParams.set("appCode",data.code);
  location.replace(back.href);
  return true;
 }catch{
  appLoginCompleting=false;
  setInlineAuthError(failMsg,false);
  showToast(failMsg,"warning",6000);
  return false;
 }
}
async function maybeCompleteAppLoginFromResult(result){
 if(!appLoginHandoff||!result?.user)return false;
 let idToken="";
 try{idToken=fbGoogleAuthProvider?.credentialFromResult(result)?.idToken||""}catch{}
 if(!idToken)return false;
 return completeAppLoginHandoff(idToken);
}
async function handleAppCodeReturn(){
 let code="";
 try{code=new URLSearchParams(location.search).get("appCode")||""}catch{}
 if(!code)return false;
 try{
  const params=new URLSearchParams(location.search);
  params.delete("appCode");
  const qs=params.toString();
  history.replaceState(null,"",location.pathname+(qs?"?"+qs:"")+location.hash);
 }catch{}
 let verifier="";
 try{
  verifier=sessionStorage.getItem(APP_LOGIN_VERIFIER_KEY)||"";
  sessionStorage.removeItem(APP_LOGIN_VERIFIER_KEY);
 }catch{}
 const failMsg=appLoginText(
  "Gmail লগইন সম্পন্ন করা যায়নি। আবার চেষ্টা করুন, অথবা ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।",
  "Gmail sign-in could not be completed. Please try again, or sign in with email and password.");
 if(!verifier){setInlineAuthError(failMsg,false);return true}
 setInlineAuthError(appLoginText("Gmail লগইন সম্পন্ন হচ্ছে…","Completing Gmail sign-in…"),false);
 try{
  const res=await fetch("/api/auth/app-code/exchange",{
   method:"POST",
   headers:{"content-type":"application/json"},
   body:JSON.stringify({code,verifier})
  });
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data?.googleIdToken)throw new Error("exchange-failed");
  await ensureFirebaseAuthReady();
  if(!auth||!fbGoogleAuthProvider||!fbSignInWithCredential)throw new Error("auth-not-ready");
  await fbSignInWithCredential(auth,fbGoogleAuthProvider.credential(data.googleIdToken));
  setInlineAuthError("",false);
 }catch{
  setInlineAuthError(failMsg,false);
  showToast(failMsg,"warning",6000);
 }
 return true;
}
function describeAuthError(err){
 const code=err?.code||"";
 if(code==="auth/unauthorized-domain")return{kind:"domain",summary:t("authErrDomain"),showRedirect:false};
 const inIframe=window.self!==window.top;
 if(code==="auth/popup-blocked"||code==="auth/operation-not-supported-in-this-environment"||code==="auth/popup-timeout"){
  const msg=language==="en"
   ?"Browser or preview frame blocked the Google popup. Allow popups in browser settings, open the app in a new tab, or sign in with Email & Password below."
   :(inIframe
    ?"প্রিভিউ ফ্রেম বা ব্রাউজার Google পপআপ ব্লক করেছে। ব্রাউজারে Pop-up Allow করুন, নতুন ট্যাবে অ্যাপ খুলুন, অথবা নিচে ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।"
    :"ব্রাউজার Google পপআপ ব্লক করেছে। অ্যাড্রেস বার থেকে Pop-up Allow করুন অথবা নিচে ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।");
  return{kind:"popup",summary:msg,showRedirect:true};
 }
 if(code==="auth/popup-closed-by-user"||code==="auth/cancelled-popup-request"){
  const msg=language==="en"
   ?"Google sign-in popup was closed or blocked before completion. Try again or use Email & Password login below."
   :"Google সাইন-ইন পপআপ সম্পন্ন হওয়ার আগেই বন্ধ বা ব্লক হয়েছে। আবার চেষ্টা করুন অথবা নিচে ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।";
  return{kind:"closed",summary:msg,showRedirect:true};
 }
 if(code==="auth/operation-not-allowed")return{kind:"provider",summary:t("authErrProviderDisabled"),showRedirect:false};
 if(code==="auth/network-request-failed")return{kind:"network",summary:t("authErrNetwork"),showRedirect:false};
 if(code==="auth/no-config")return{kind:"config",summary:t("authErrNoKey"),showRedirect:false};
 return{kind:"other",summary:language==="en"?"Sign-in did not complete. Please try again, or use Email & Password below.":"লগইন সম্পন্ন হয়নি। আবার চেষ্টা করুন, অথবা নিচে ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।",showRedirect:true};
}
let gisLoadPromise=null,gisInitializedClient="",gisPendingResolver=null;
async function handleGisCredential(response){
 const idToken=response?.credential;
 if(!idToken||!auth||!fbGoogleAuthProvider||!fbSignInWithCredential)return false;
 try{
  const cred=fbGoogleAuthProvider.credential(idToken);
  await fbSignInWithCredential(auth,cred);
  if(appLoginHandoff){
   const handedOff=await completeAppLoginHandoff(idToken);
   if(handedOff)return true;
  }
  closeAuthHelpModal();
  closeAuthModal();
  setInlineAuthError("",false);
  return true;
 }catch(err){
  const info=describeAuthError(err);
  setInlineAuthError(info.summary,true);
  return false;
 }
}
function ensureGisInitialized(){
 const clientId=String(firebaseConfig?.oAuthClientId||PUBLIC_FIREBASE_CONFIG.oAuthClientId||"").trim();
 if(!clientId)return Promise.resolve(false);
 if(window.google?.accounts?.id&&gisInitializedClient===clientId)return Promise.resolve(true);
 if(!gisLoadPromise){
  gisLoadPromise=new Promise(resolve=>{
   if(window.google?.accounts?.id){resolve(true);return;}
   const existing=document.querySelector('script[data-sera-gis="1"]');
   if(existing){
    existing.addEventListener("load",()=>resolve(Boolean(window.google?.accounts?.id)),{once:true});
    existing.addEventListener("error",()=>resolve(false),{once:true});
    setTimeout(()=>resolve(Boolean(window.google?.accounts?.id)),5000);
    return;
   }
   const sc=document.createElement("script");
   sc.src="https://accounts.google.com/gsi/client";
   sc.async=true;
   sc.defer=true;
   sc.dataset.seraGis="1";
   const timer=setTimeout(()=>resolve(Boolean(window.google?.accounts?.id)),6000);
   sc.onload=()=>{clearTimeout(timer);resolve(Boolean(window.google?.accounts?.id));};
   sc.onerror=()=>{clearTimeout(timer);resolve(false);};
   document.head.appendChild(sc);
  }).then(ok=>{
   if(!ok){gisLoadPromise=null;return false;}
   try{
    window.google.accounts.id.initialize({
     client_id:clientId,
     callback:async resp=>{
      const okCred=await handleGisCredential(resp);
      if(gisPendingResolver){
       const fn=gisPendingResolver;
       gisPendingResolver=null;
       fn(okCred);
      }
     },
     use_fedcm_for_prompt:true,
     itp_support:true,
     context:"signin",
     cancel_on_tap_outside:false
    });
    gisInitializedClient=clientId;
    return true;
   }catch{
    gisLoadPromise=null;
    return false;
   }
  });
 }
 return gisLoadPromise;
}
async function tryGisOneTapPrompt(){
 const ready=await ensureGisInitialized();
 if(!ready||!window.google?.accounts?.id)return false;
 return new Promise(resolve=>{
  let settled=false;
  const finish=val=>{
   if(settled)return;
   settled=true;
   if(gisPendingResolver===onCred)gisPendingResolver=null;
   clearTimeout(displayGuard);
   resolve(Boolean(val));
  };
  const onCred=ok=>finish(ok);
  gisPendingResolver=onCred;
  const displayGuard=setTimeout(()=>finish(false),2500);
  try{
   window.google.accounts.id.prompt(notification=>{
    if(notification.isDisplayed?.()){
     clearTimeout(displayGuard);
     setTimeout(()=>finish(false),20000);
    }else if(notification.isNotDisplayed?.()||notification.isSkippedMoment?.()||notification.isDismissedMoment?.()){
     finish(false);
    }
   });
  }catch{
   finish(false);
  }
 });
}
async function renderGisFallbackButtons(showEntrySlot=false){
 const ready=await ensureGisInitialized();
 if(!ready||!window.google?.accounts?.id)return false;
 const slots=[$("auth-help-gis-wrap")];
 if(showEntrySlot)slots.push($("entry-gis-fallback"));
 let renderedAny=false;
 slots.forEach(slot=>{
  if(!slot)return;
  try{
   slot.replaceChildren();
   const w=Math.min(340,Math.max(220,Math.floor((slot.parentElement?.clientWidth||320)-24)));
   window.google.accounts.id.renderButton(slot,{
    type:"standard",
    theme:"outline",
    size:"large",
    text:"continue_with",
    shape:"pill",
    width:w,
    locale:language==="en"?"en":"bn"
   });
   slot.hidden=false;
   renderedAny=true;
  }catch{}
 });
 return renderedAny;
}
function openAuthHelpModal(err){
 lastAuthError=err;
 const info=describeAuthError(err);
 const modalEl=$("auth-help-modal"),msgEl=$("auth-help-message"),redirBtn=$("auth-retry-redirect-btn");
 if(msgEl)msgEl.textContent=info.summary;
 if(redirBtn)redirBtn.hidden=!info.showRedirect||isLocalAppHost()||!auth||!provider||window.self!==window.top;
 if(info.showRedirect)renderGisFallbackButtons(true).catch(()=>{});
 if(modalEl)modalEl.style.display="flex";
}
function closeAuthHelpModal(){
 const modalEl=$("auth-help-modal");
 if(modalEl)modalEl.style.display="none";
}
function setGoogleLoginLoading(on){
 const btns=[loginBtn,$("entry-google-login-btn"),$("modal-google-login-btn"),$("admin-google-signin-btn")].filter(Boolean);
 btns.forEach(btn=>{
  btn.disabled=on;
  const span=btn.querySelector("span");
  const icon=btn.querySelector("i");
  if(on){
   if(span&&!btn.dataset.prevLabel)btn.dataset.prevLabel=span.textContent;
   if(icon&&!btn.dataset.prevIcon)btn.dataset.prevIcon=icon.className;
   if(icon)icon.className="fa-solid fa-spinner fa-spin";
   if(span)span.textContent=language==="en"?"Signing in with Google...":"গুগল লগইন হচ্ছে...";
  }else{
   if(icon&&btn.dataset.prevIcon){icon.className=btn.dataset.prevIcon;delete btn.dataset.prevIcon;}
   if(span&&btn.dataset.prevLabel){
    span.textContent=btn.dataset.prevLabel;
    delete btn.dataset.prevLabel;
   }
  }
 });
}
function withAuthTimeout(promise,ms){
 return Promise.race([
  promise,
  new Promise((_,reject)=>setTimeout(()=>reject({code:"auth/popup-timeout",message:"Google sign-in popup timed out"}),ms))
 ]);
}
async function startGoogleRedirectFallback(reasonMsg){
 if(isLocalAppHost()){await startAppGoogleLoginHandoff();return true}
 const recent=(()=>{try{return Date.now()-Number(sessionStorage.getItem("sera-google-redir-at")||0)<90000}catch{return false}})();
 if(recent||window.self!==window.top||!auth||!provider||!signInWithRedirect)return false;
 const msg=reasonMsg||(language==="en"?"Popup did not open. Continuing with redirect sign-in...":"পপআপ খোলেনি। এখন রিডাইরেক্ট লগইনে যাচ্ছি, একটু অপেক্ষা করুন...");
 setInlineAuthError(msg,false);
 showToast(msg,"info",4000);
 try{sessionStorage.setItem("sera-google-redir-at",String(Date.now()))}catch{}
 await signInWithRedirect(auth,provider);
 return true;
}
async function triggerGoogleLogin(useRedirect=false){
 if(authLoginBusy){
  const msg=language==="en"?"Google sign-in is already in progress. Please wait a few seconds.":"Google লগইনের আগের চেষ্টা চলছে। কয়েক সেকেন্ড অপেক্ষা করুন, পপআপ এলে সেখানে অ্যাকাউন্ট বেছে নিন।";
  setInlineAuthError(msg,false);
  showToast(msg,"info",3500);
  return;
 }
 authLoginBusy=true;authLoginBusySince=Date.now();
 setGoogleLoginLoading(true);
 setInlineAuthError("",false);
 let redirecting=false;
 try{
  if(isLocalAppHost()){
   // Inside the app (localhost origin) Google sign-in cannot run here;
   // hand off to the secure cloud login page and return with a code.
   redirecting=true;
   await startAppGoogleLoginHandoff();
   return;
  }
  showToast(language==="en"?"Opening Google sign-in...":"Google লগইন খুলছে, একটু অপেক্ষা করুন...","info",2500);
  const isStandalonePwa=Boolean(window.matchMedia?.("(display-mode: standalone)")?.matches||window.navigator?.standalone===true);
  // Popup must start inside the click gesture: if auth is ready, call
  // signInWithPopup synchronously, before any await, or browsers block it silently.
  if(!useRedirect&&!isStandalonePwa&&auth&&provider&&signInWithPopup){
   const popupResult=await withAuthTimeout(signInWithPopup(auth,provider),30000);
   closeAuthHelpModal();
   if(appLoginHandoff)redirecting=await maybeCompleteAppLoginFromResult(popupResult);
   return;
  }
  if(!auth||!provider||!signInWithPopup){
   const prepMsg=language==="en"?"Preparing Google sign-in, please wait...":"Google লগইন প্রস্তুত হচ্ছে, একটু অপেক্ষা করুন...";
   setInlineAuthError(prepMsg,false);
   await withAuthTimeout(ensureFirebaseAuthReady(),12000).catch(() => false);
  }
  if(!auth||!provider){
   const err={code:"auth/no-config",message:t("authErrNoKey")};
   setInlineAuthError(t("authErrNoKey"),true);
   showToast(t("authErrNoKey"),"warning",5000);
   openAuthHelpModal(err);
   return;
  }
  if(useRedirect){
   redirecting=await startGoogleRedirectFallback(language==="en"?"Continuing with redirect sign-in...":"রিডাইরেক্ট লগইনে যাচ্ছি, একটু অপেক্ষা করুন...");
   if(redirecting)return;
   throw {code:"auth/operation-not-supported-in-this-environment",message:"Redirect sign-in unavailable here"};
  }
  if(isStandalonePwa){
   setInlineAuthError(language==="en"?"Opening Google sign-in...":"Google লগইন খুলছে, একটু অপেক্ষা করুন...",false);
   const gisOk=await withAuthTimeout(tryGisOneTapPrompt(),8000).catch(()=>false);
   if(gisOk){setInlineAuthError("",false);return;}
  }
  const popupResult=await withAuthTimeout(signInWithPopup(auth,provider),30000);
  closeAuthHelpModal();
  if(appLoginHandoff)redirecting=await maybeCompleteAppLoginFromResult(popupResult);
 }catch(e){
  const popupBlocked=e?.code==="auth/popup-blocked"||e?.code==="auth/operation-not-supported-in-this-environment"||e?.code==="auth/popup-timeout";
  const popupClosed=e?.code==="auth/popup-closed-by-user"||e?.code==="auth/cancelled-popup-request";
  if(popupBlocked){
   try{
    redirecting=await startGoogleRedirectFallback();
    if(redirecting)return;
   }catch(redirectErr){e=redirectErr;}
  }
  const info=describeAuthError(e);
  setInlineAuthError(info.summary,true);
  showToast(info.summary,"warning",6000);
  if(popupBlocked||popupClosed){
   await renderGisFallbackButtons(true).catch(()=>{});
  }
  if(info.kind==="domain"||info.kind==="popup"||info.kind==="closed"||info.kind==="provider"||info.kind==="other"||info.kind==="config"){
   openAuthHelpModal(e);
  }
 }finally{
  authLoginBusy=false;authLoginBusySince=0;
  if(!redirecting)setGoogleLoginLoading(false);
 }
}
function openAuthModal(tab="login"){
 const m=$("auth-modal");
 if(!m)return;
 setAuthTab(tab);
 const errEl=$("ws-auth-error");
 if(errEl){errEl.hidden=true;errEl.textContent=""}
 m.style.display="flex";
}
function closeAuthModal(){
 const m=$("auth-modal");
 if(m)m.style.display="none";
}
function normalizeEmailAliasClient(raw){
 const cleaned=String(raw||"").trim().toLowerCase();
 if(!cleaned||cleaned.length>160||!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned))return"";
 const at=cleaned.lastIndexOf("@");
 let local=cleaned.slice(0,at),domain=cleaned.slice(at+1);
 if(domain==="googlemail.com")domain="gmail.com";
 if(domain==="gmail.com"){
  const plusIdx=local.indexOf("+");
  if(plusIdx>0)local=local.slice(0,plusIdx);
  local=local.replace(/\./g,"");
 }
 return local&&domain?`${local}@${domain}`:"";
}
function hideAuthAuxViews(prefix){
 const mfa=$(prefix+"-mfa-form"),rec=$(prefix+"-recovery-box"),reset=$(prefix+"-recover-reset-form");
 if(mfa)mfa.hidden=true;
 if(rec)rec.hidden=true;
 if(reset)reset.hidden=true;
 pendingMfaChallenge=null;
}
function setAuthTab(tab){
 const isReg=tab==="register";
 $("auth-tab-login")?.classList.toggle("active",!isReg);
 $("auth-tab-register")?.classList.toggle("active",isReg);
 $("auth-tab-login")?.setAttribute("aria-selected",String(!isReg));
 $("auth-tab-register")?.setAttribute("aria-selected",String(isReg));
 hideAuthAuxViews("ws");
 if($("ws-login-form"))$("ws-login-form").hidden=isReg;
 if($("ws-register-form"))$("ws-register-form").hidden=!isReg;
 const errEl=$("ws-auth-error");
 if(errEl){errEl.hidden=true;errEl.textContent=""}
}
function setWsAuthError(msg){
 const errEl=$("ws-auth-error");
 if(errEl){errEl.hidden=!msg;errEl.textContent=msg||"";}
 const entryErr=$("entry-auth-error");
 if(entryErr){entryErr.hidden=!msg;entryErr.textContent=msg||"";}
 const entryHelp=$("entry-auth-help-btn");
 if(entryHelp&&!msg)entryHelp.hidden=true;
}
function setEntryAuthTab(tab){
 const isReg=tab==="register";
 $("entry-auth-tab-login")?.classList.toggle("active",!isReg);
 $("entry-auth-tab-register")?.classList.toggle("active",isReg);
 $("entry-auth-tab-login")?.setAttribute("aria-selected",String(!isReg));
 $("entry-auth-tab-register")?.setAttribute("aria-selected",String(isReg));
 hideAuthAuxViews("entry");
 if($("entry-login-form"))$("entry-login-form").hidden=isReg;
 if($("entry-register-form"))$("entry-register-form").hidden=!isReg;
 setWsAuthError("");
}
// Acquisition links use /login?signup=1. That intent must open the
// new-account form directly instead of landing on the login tab and
// making a first-time visitor hunt for the register tab. Accept the
// common truthy spellings, but never treat signup=0/false as signup.
function signupRequestedFromUrl(search=location.search||""){
 try{
  const value=String(new URLSearchParams(search||"").get("signup")||"").trim().toLowerCase();
  return ["1","true","yes","register"].includes(value);
 }catch{return false}
}
function applySignupEntryTab(){
 if(!signupRequestedFromUrl())return false;
 setEntryAuthTab("register");
 setAuthTab("register");
 return true;
}
applySignupEntryTab();
loginBtn.addEventListener("click",()=>openAuthModal("login"));
$("modal-google-login-btn")?.addEventListener("click",()=>{closeAuthModal();triggerGoogleLogin(false)});
$("auth-modal-close-btn")?.addEventListener("click",closeAuthModal);
$("auth-modal")?.addEventListener("click",e=>{if(e.target===$("auth-modal"))closeAuthModal()});
$("auth-tab-login")?.addEventListener("click",()=>setAuthTab("login"));
$("auth-tab-register")?.addEventListener("click",()=>setAuthTab("register"));
async function staticLegacySha256(password,salt){
 if(window.crypto?.subtle){
  const bytes=new TextEncoder().encode(`${salt}:${password}`);
  const buf=await window.crypto.subtle.digest("SHA-256",bytes);
  return[...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,"0")).join("");
 }
 return"";
}
function staticRandomHex(byteCount=16){
 if(window.crypto?.getRandomValues){
  const arr=new Uint8Array(byteCount);
  window.crypto.getRandomValues(arr);
  return[...arr].map(b=>b.toString(16).padStart(2,"0")).join("");
 }
 return Math.random().toString(36).slice(2)+Date.now().toString(36);
}
async function staticHashPass(password,salt){
 const cleanSalt=String(salt||"");
 if(window.crypto?.subtle&&typeof window.crypto.subtle.importKey==="function"&&typeof window.crypto.subtle.deriveBits==="function"){
  const key=await window.crypto.subtle.importKey("raw",new TextEncoder().encode(String(password||"")),"PBKDF2",false,["deriveBits"]);
  const bits=await window.crypto.subtle.deriveBits({name:"PBKDF2",salt:new TextEncoder().encode(cleanSalt),iterations:100000,hash:"SHA-256"},key,256);
  return"pbkdf2$100000$"+[...new Uint8Array(bits)].map(b=>b.toString(16).padStart(2,"0")).join("");
 }
 return staticLegacySha256(password,cleanSalt);
}
async function staticVerifyPass(password,salt,storedHash){
 const target=String(storedHash||"");
 if(!target)return false;
 if(target.startsWith("pbkdf2$")){
  return(await staticHashPass(password,salt))===target;
 }
 return(await staticLegacySha256(password,salt))===target;
}
function staticGetAccounts(){
 try{return JSON.parse(localStorage.getItem("sera-static-ws-users")||"{}")}catch{return{}}
}
function staticSaveAccounts(map){
 try{localStorage.setItem("sera-static-ws-users",JSON.stringify(map))}catch{}
}
async function staticFallbackAuth({mode,name,identifier,password}){
 const rawId=String(identifier||"").trim().toLowerCase();
 const canonical=normalizeEmailAliasClient(rawId);
 const id=canonical||rawId;
 if(mode==="register"&&!canonical)throw new Error(t("authValidEmailRequired"));
 if(!id||id.length<3)throw new Error(t("authValidEmailRequired"));
 if(!password||password.length<6)throw new Error("পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।");
 if(rawId.includes("@"))await ensureFirebaseAuthReady().catch(()=>false);
 if(auth&&rawId.includes("@")&&fbCreateUserWithEmailAndPassword&&fbSignInWithEmailAndPassword){
  try{
   if(mode==="register"){
    const cred=await fbCreateUserWithEmailAndPassword(auth,rawId,password);
    if(name&&fbUpdateProfile){await fbUpdateProfile(cred.user,{displayName:name}).catch(()=>{})}
    return{firebaseDirect:true,user:cred.user};
   }
   const cred=await fbSignInWithEmailAndPassword(auth,rawId,password);
   return{firebaseDirect:true,user:cred.user};
  }catch(fbErr){
   const code=fbErr?.code||"";
   if(code!=="auth/operation-not-allowed"&&code!=="auth/unauthorized-domain"){
    throw fbErr;
   }
  }
 }
 staticHostMode=true;
 const accounts=staticGetAccounts();
 if(mode==="register"){
  if(accounts[id]||accounts[rawId])throw new Error("এই ইমেইল ঠিকানায় আগেই একটি অ্যাকাউন্ট খোলা আছে। অনুগ্রহ করে লগইন করুন।");
  const salt=staticRandomHex(16);
  const hash=await staticHashPass(password,salt);
  const uid="ws_loc_"+Date.now().toString(36)+"_"+staticRandomHex(4);
  accounts[id]={uid,identifier:rawId,canonicalEmail:canonical,displayName:name||rawId.split("@")[0]||"User",salt,hash};
  staticSaveAccounts(accounts);
  const userObj={uid,email:rawId,canonicalEmail:canonical,displayName:accounts[id].displayName,workspaceAuth:true,staticLocal:true};
  try{localStorage.setItem("sera-static-ws-session",JSON.stringify(userObj))}catch{}
  return{firebaseDirect:false,user:userObj};
 }
 const rec=accounts[id]||accounts[rawId];
 if(!rec||!(await staticVerifyPass(password,rec.salt,rec.hash)))throw new Error("ইমেইল অথবা পাসওয়ার্ড সঠিক নয়।");
 const userObj={uid:rec.uid,email:rec.identifier||rawId,canonicalEmail:rec.canonicalEmail||canonical,displayName:rec.displayName,workspaceAuth:true,staticLocal:true};
 try{localStorage.setItem("sera-static-ws-session",JSON.stringify(userObj))}catch{}
 return{firebaseDirect:false,user:userObj};
}
async function fetchBotChallengeToken(){
 try{
  const res=await fetch("/api/security/challenge",{cache:"no-store",headers:{"x-requested-with":"fetch"}});
  const data=await res.json().catch(()=>null);
  return data?.challengeToken||"";
 }catch{return ""}
}
function b64UrlToBuf(str){
 const pad="=".repeat((4-(str.length%4))%4);
 const b64=(str+pad).replace(/-/g,"+").replace(/_/g,"/");
 const bin=atob(b64);
 const bytes=new Uint8Array(bin.length);
 for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
 return bytes.buffer;
}
function bufToB64Url(buf){
 const bytes=new Uint8Array(buf);
 let bin="";
 for(let i=0;i<bytes.length;i++)bin+=String.fromCharCode(bytes[i]);
 return btoa(bin).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
async function signInWithPasskey(uiPrefix="entry"){
 setWsAuthError("");
 if(!window.PublicKeyCredential||!navigator.credentials?.get){
  setWsAuthError(t("authPasskeyMissing"));
  return;
 }
 try{
  const emailHint=$(uiPrefix+"-login-id")?.value?.trim()||"";
  const optRes=await fetch("/api/auth/passkey/login-options",{
   method:"POST",
   headers:{"content-type":"application/json","x-requested-with":"fetch"},
   body:JSON.stringify({email:emailHint})
  });
  const optData=await optRes.json().catch(()=>({}));
  if(!optRes.ok||!optData?.options)throw new Error(optData.error||"Passkey challenge failed");
  const pubKey={
   ...optData.options,
   challenge:b64UrlToBuf(optData.options.challenge),
   allowCredentials:(optData.options.allowCredentials||[]).map(c=>({...c,id:b64UrlToBuf(c.id)}))
  };
  const cred=await navigator.credentials.get({publicKey:pubKey});
  if(!cred)throw new Error("Passkey sign-in cancelled.");
  const verRes=await fetch("/api/auth/passkey/login-verify",{
   method:"POST",
   headers:{"content-type":"application/json","x-requested-with":"fetch"},
   body:JSON.stringify({
    challengeId:optData.challengeId,
    id:cred.id,
    rawId:bufToB64Url(cred.rawId),
    clientDataJSON:bufToB64Url(cred.response.clientDataJSON),
    authenticatorData:bufToB64Url(cred.response.authenticatorData),
    signature:bufToB64Url(cred.response.signature)
   })
  });
  const verData=await verRes.json().catch(()=>({}));
  if(!verRes.ok||!verData.user)throw new Error(verData.error||"Passkey verification failed");
  staticHostMode=false;
  setWorkspaceSessionToken(verData.token||"",verData.accessExpiresAt);
  workspaceUser=verData.user;
  authMode="workspace";
  authInitialSettled=true;
  closeAuthModal();
  handleAuthState(workspaceUser);
  showToast(t("authPasskeySuccess"),"success",2800);
 }catch(err){
  if(err?.name==="SecurityError"||/invalid domain|not a registrable|rpId/i.test(String(err?.message||""))){
   setWsAuthError(language==="en"?"Passkey does not work on this address. Open the official website (sera-business-hub.onrender.com) and try again, or sign in with Google / Email & Password.":"এই ঠিকানায় Passkey কাজ করবে না। অফিসিয়াল ওয়েবসাইট (sera-business-hub.onrender.com) খুলে আবার চেষ্টা করুন, অথবা Google / ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।");
   return;
  }
  if(err?.name==="NotAllowedError"){
   setWsAuthError(language==="en"?"Passkey sign-in was cancelled or no passkey is registered on this device. Sign in with Google or Email & Password, then add a passkey from Settings.":"Passkey লগইন বাতিল হয়েছে অথবা এই ডিভাইসে Passkey নিবন্ধিত নেই। Google অথবা ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করে Settings থেকে Passkey যোগ করুন।");
   return;
  }
  setWsAuthError(err?.message||"Passkey sign-in failed");
 }
}
const COMMON_PASSWORDS_CLIENT=new Set(["password","password1","password123","12345678","123456789","1234567890","qwerty123","11111111","abc12345","abcd1234","admin123","welcome1","bangladesh","bangladesh1","dhaka123","sera1234","business1","bkash123","nagad123","freefire","pubg1234"]);
function newPasswordProblem(password,email=""){
 const pw=String(password||"");
 if(pw.length<8||pw.length>128||!/[A-Za-z]/.test(pw)||!/[0-9]/.test(pw))return language==="en"?"Use at least 8 characters with a letter and a number.":"কমপক্ষে ৮ অক্ষর, একটি ইংরেজি অক্ষর ও একটি সংখ্যা দিন।";
 if(COMMON_PASSWORDS_CLIENT.has(pw.toLowerCase()))return language==="en"?"That password is too common. Choose a stronger one.":"এই পাসওয়ার্ডটি খুব সহজ ও পরিচিত। অন্য একটি শক্ত পাসওয়ার্ড দিন।";
 const local=String(email||"").split("@")[0].toLowerCase().replace(/[^a-z0-9]/g,"");
 if(local.length>=4&&pw.toLowerCase().replace(/[^a-z0-9]/g,"").includes(local))return language==="en"?"Do not put your email name in the password.":"পাসওয়ার্ডে নিজের ইমেইলের নাম রাখা যাবে না।";
 return "";
}
function passwordStrengthLabel(password){
 const pw=String(password||"");
 if(!pw)return{text:"",cls:""};
 if(newPasswordProblem(pw))return{text:language==="en"?"Weak password — 8+ characters, letter + number, not a common one.":"দুর্বল পাসওয়ার্ড — ৮+ অক্ষর, অক্ষর + সংখ্যা, পরিচিত পাসওয়ার্ড নয়।",cls:"is-weak"};
 let score=0;
 if(pw.length>=12)score++;
 if(/[A-Z]/.test(pw)&&/[a-z]/.test(pw))score++;
 if(/[^A-Za-z0-9]/.test(pw))score++;
 if(score>=2)return{text:language==="en"?"Strong password ✓":"শক্ত পাসওয়ার্ড ✓",cls:"is-strong"};
 return{text:language==="en"?"Okay password. Longer or with a symbol (#, @) is stronger.":"চলবে। আরও লম্বা বা চিহ্ন (#, @) দিলে আরও শক্ত হবে।",cls:"is-ok"};
}
function bindPasswordTogglesAndStrength(){
 document.querySelectorAll("[data-toggle-password]").forEach(btn=>{
  btn.addEventListener("click",()=>{
   const input=$(btn.dataset.togglePassword);
   if(!input)return;
   const show=input.type==="password";
   input.type=show?"text":"password";
   btn.setAttribute("aria-pressed",String(show));
   btn.setAttribute("aria-label",show?(language==="en"?"Hide password":"পাসওয়ার্ড লুকান"):(language==="en"?"Show password":"পাসওয়ার্ড দেখুন"));
   const icon=btn.querySelector("i");
   if(icon)icon.className=show?"fa-solid fa-eye-slash":"fa-solid fa-eye";
   input.focus();
  });
 });
 [["entry-reg-pass","entry-reg-pass-strength"],["ws-reg-pass","ws-reg-pass-strength"]].forEach(([inputId,hintId])=>{
  const input=$(inputId),hint=$(hintId);
  if(!input||!hint)return;
  input.addEventListener("input",()=>{
   const r=passwordStrengthLabel(input.value);
   hint.textContent=r.text;
   hint.className="auth-pass-strength "+r.cls;
  });
 });
 if(!window.PublicKeyCredential||!navigator.credentials?.get){
  ["entry-passkey-login-btn","ws-passkey-login-btn"].forEach(id=>{const b=$(id);if(b)b.hidden=true;});
 }
}
bindPasswordTogglesAndStrength();
async function performPasswordAuth({mode,name="",identifier="",password="",submitBtn=null,formEl=null,uiPrefix="entry"}){
 setWsAuthError("");
 const cleanId=String(identifier||"").trim();
 if(mode==="register"&&!normalizeEmailAliasClient(cleanId)){
  setWsAuthError(t("authValidEmailRequired"));
  return;
 }
 if(mode==="register"){
  const pwProblem=newPasswordProblem(password,cleanId);
  if(pwProblem){setWsAuthError(pwProblem);return;}
 }
 if(submitBtn)submitBtn.disabled=true;
 try{
  const endpoint=mode==="register"?"/api/auth/register":"/api/auth/login";
  const trapVal=formEl?.querySelector('input[name="company_website"]')?.value||"";
  let botChallenge=await fetchBotChallengeToken();
  const buildPayload=()=>mode==="register"
   ?{name,email:cleanId,identifier:cleanId,password,botChallenge,company_website:trapVal}
   :{identifier:cleanId,password,botChallenge,company_website:trapVal};
  let res=null,data=null;
  const sendAuthReq=async()=>{
   res=await fetch(endpoint,{
    method:"POST",
    headers:{"content-type":"application/json","x-requested-with":"fetch"},
    body:JSON.stringify(buildPayload())
   });
   const ct=res.headers.get("content-type")||"";
   data=ct.includes("application/json")?await res.json().catch(()=>null):null;
  };
  try{await sendAuthReq()}catch{}
  if(res&&res.status===403&&data?.challengeRequired){
   botChallenge=await fetchBotChallengeToken();
   if(botChallenge){try{await sendAuthReq()}catch{}}
  }
  if(res&&res.ok&&data&&data.mfaRequired&&data.challengeId){
   pendingMfaChallenge={challengeId:data.challengeId,uiPrefix};
   if($(uiPrefix+"-login-form"))$(uiPrefix+"-login-form").hidden=true;
   if($(uiPrefix+"-mfa-form"))$(uiPrefix+"-mfa-form").hidden=false;
   if($(uiPrefix+"-mfa-code")){$(uiPrefix+"-mfa-code").value="";$(uiPrefix+"-mfa-code").focus();}
   return;
  }
  if(res&&res.ok&&data&&data.user){
   staticHostMode=false;
   setWorkspaceSessionToken(data.token||"",data.accessExpiresAt);
   workspaceUser=data.user;
   authMode="workspace";
   authInitialSettled=true;
   formEl?.reset();
   closeAuthModal();
   handleAuthState(workspaceUser);
   showToast(mode==="register"?(language==="en"?"Account created. Verify your email in Settings.":"অ্যাকাউন্ট তৈরি হয়েছে। সেটিংস থেকে ইমেইল যাচাই করুন।"):t("authWorkspaceWelcome"),"success",3600);
   return;
  }
  if(res&&res.status===401&&mode==="login"&&normalizeEmailAliasClient(cleanId)){
   const fbRes=await staticFallbackAuth({mode,name,identifier:cleanId,password}).catch(()=>null);
   if(fbRes&&fbRes.firebaseDirect){
    authInitialSettled=true;formEl?.reset();closeAuthModal();
    showToast(mode==="register"?(language==="en"?"Account created. Verify your email in Settings.":"অ্যাকাউন্ট তৈরি হয়েছে। সেটিংস থেকে ইমেইল যাচাই করুন।"):t("authWorkspaceWelcome"),"success",3600);return;
   }
  }
  if(res&&![404,405,501].includes(res.status)){
   if(res.status===409&&mode==="register"&&$(uiPrefix+"-login-id")){
    $(uiPrefix+"-login-id").value=cleanId;
   }
   throw new Error(data?.error||`Login server error (${res.status}). Please try again.`);
  }
  if(!res&&navigator.onLine!==false){
   throw new Error(t("authErrNetwork"));
  }
  const fbRes=await staticFallbackAuth({mode,name,identifier:cleanId,password});
  authInitialSettled=true;
  formEl?.reset();
  closeAuthModal();
  if(!fbRes.firebaseDirect){
   workspaceUser=fbRes.user;
   authMode="workspace";
   handleAuthState(workspaceUser);
  }
  showToast(mode==="register"?(language==="en"?"Account created. Verify your email in Settings.":"অ্যাকাউন্ট তৈরি হয়েছে। সেটিংস থেকে ইমেইল যাচাই করুন।"):t("authWorkspaceWelcome"),"success",3600);
 }catch(err){
  setWsAuthError(err?.message||(mode==="register"?"Registration failed":"Login failed"));
 }finally{
  if(submitBtn)submitBtn.disabled=false;
 }
}
async function submitMfaChallenge(uiPrefix,codeInput,submitBtn){
 setWsAuthError("");
 const code=String(codeInput?.value||"").trim();
 if(!pendingMfaChallenge?.challengeId){
  hideAuthAuxViews(uiPrefix);
  if($(uiPrefix+"-login-form"))$(uiPrefix+"-login-form").hidden=false;
  return;
 }
 if(submitBtn)submitBtn.disabled=true;
 try{
  const res=await fetch("/api/auth/login/mfa",{
   method:"POST",
   headers:{"content-type":"application/json","x-requested-with":"fetch"},
   body:JSON.stringify({challengeId:pendingMfaChallenge.challengeId,totpCode:code})
  });
  const data=await res.json().catch(()=>({}));
  if(!res.ok||!data.user)throw new Error(data.error||"MFA verification failed");
  pendingMfaChallenge=null;
  staticHostMode=false;
  setWorkspaceSessionToken(data.token||"",data.accessExpiresAt);
  workspaceUser=data.user;
  authMode="workspace";
  authInitialSettled=true;
  hideAuthAuxViews(uiPrefix);
  closeAuthModal();
  handleAuthState(workspaceUser);
  showToast(mode==="register"?(language==="en"?"Account created. Verify your email in Settings.":"অ্যাকাউন্ট তৈরি হয়েছে। সেটিংস থেকে ইমেইল যাচাই করুন।"):t("authWorkspaceWelcome"),"success",3600);
 }catch(err){
  setWsAuthError(err.message);
 }finally{
  if(submitBtn)submitBtn.disabled=false;
 }
}
function bindAuthUiPrefix(prefix){
 $(prefix+"-forgot-pass-btn")?.addEventListener("click",()=>{
  setWsAuthError("");
  if($(prefix+"-login-form"))$(prefix+"-login-form").hidden=true;
  if($(prefix+"-register-form"))$(prefix+"-register-form").hidden=true;
  if($(prefix+"-mfa-form"))$(prefix+"-mfa-form").hidden=true;
  if($(prefix+"-recovery-box"))$(prefix+"-recovery-box").hidden=false;
  const loginVal=$(prefix+"-login-id")?.value?.trim()||"";
  if(loginVal&&$(prefix+"-recover-email"))$(prefix+"-recover-email").value=loginVal;
 });
 $(prefix+"-recover-close-btn")?.addEventListener("click",()=>{
  setWsAuthError("");
  hideAuthAuxViews(prefix);
  if($(prefix+"-login-form"))$(prefix+"-login-form").hidden=false;
 });
 $(prefix+"-mfa-cancel")?.addEventListener("click",()=>{
  setWsAuthError("");
  hideAuthAuxViews(prefix);
  if($(prefix+"-login-form"))$(prefix+"-login-form").hidden=false;
 });
 $(prefix+"-mfa-form")?.addEventListener("submit",e=>{
  e.preventDefault();
  submitMfaChallenge(prefix,$(prefix+"-mfa-code"),$(prefix+"-mfa-submit"));
 });
 $(prefix+"-recover-req-form")?.addEventListener("submit",async e=>{
  e.preventDefault();
  setWsAuthError("");
  const email=$(prefix+"-recover-email")?.value?.trim()||"";
  if(!normalizeEmailAliasClient(email)){setWsAuthError(t("authValidEmailRequired"));return}
  const trapVal=e.target?.querySelector('input[name="company_website"]')?.value||"";
  const btn=$(prefix+"-recover-req-btn");
  if(btn)btn.disabled=true;
  try{
   const botChallenge=await fetchBotChallengeToken();
   const res=await fetch("/api/auth/recover",{
    method:"POST",
    headers:{"content-type":"application/json","x-requested-with":"fetch"},
    body:JSON.stringify({email,botChallenge,company_website:trapVal})
   });
   const data=await res.json().catch(()=>({}));
   if(!res.ok)throw new Error(data.error||"Recovery failed");
   setWsAuthError(data.message||"Recovery instructions ready.");
   if($(prefix+"-recover-reset-form"))$(prefix+"-recover-reset-form").hidden=false;
  }catch(err){
   setWsAuthError(err.message);
  }finally{
   if(btn)btn.disabled=false;
  }
 });
 $(prefix+"-recover-reset-form")?.addEventListener("submit",async e=>{
  e.preventDefault();
  setWsAuthError("");
  const email=$(prefix+"-recover-email")?.value?.trim()||"";
  const recoveryCode=$(prefix+"-recover-code")?.value?.trim()||"";
  const newPassword=$(prefix+"-recover-newpass")?.value||"";
  const btn=$(prefix+"-recover-reset-btn");
  if(btn)btn.disabled=true;
  try{
   const res=await fetch("/api/auth/reset-password",{
    method:"POST",
    headers:{"content-type":"application/json","x-requested-with":"fetch"},
    body:JSON.stringify({email,recoveryCode,newPassword})
   });
   const data=await res.json().catch(()=>({}));
   if(!res.ok||!data.user)throw new Error(data.error||"Reset failed");
   staticHostMode=false;
   setWorkspaceSessionToken(data.token||"",data.accessExpiresAt);
   workspaceUser=data.user;
   authMode="workspace";
   authInitialSettled=true;
   e.target.reset();
   hideAuthAuxViews(prefix);
   closeAuthModal();
   handleAuthState(workspaceUser);
   showToast(t("authResetSuccess"),"success",3200);
  }catch(err){
   setWsAuthError(err.message);
  }finally{
   if(btn)btn.disabled=false;
  }
 });
}
bindAuthUiPrefix("entry");
bindAuthUiPrefix("ws");
$("entry-passkey-login-btn")?.addEventListener("click",()=>signInWithPasskey("entry"));
$("ws-passkey-login-btn")?.addEventListener("click",()=>signInWithPasskey("ws"));
$("ws-login-form")?.addEventListener("submit",e=>{
 e.preventDefault();
 performPasswordAuth({mode:"login",identifier:$("ws-login-id")?.value||"",password:$("ws-login-pass")?.value||"",submitBtn:$("ws-login-submit"),formEl:e.target,uiPrefix:"ws"});
});
$("ws-register-form")?.addEventListener("submit",e=>{
 e.preventDefault();
 performPasswordAuth({mode:"register",name:$("ws-reg-name")?.value||"",identifier:$("ws-reg-id")?.value||"",password:$("ws-reg-pass")?.value||"",submitBtn:$("ws-reg-submit"),formEl:e.target,uiPrefix:"ws"});
});
$("entry-google-login-btn")?.addEventListener("click",()=>triggerGoogleLogin(false));
["entry-google-login-btn","modal-google-login-btn","admin-google-signin-btn"].forEach(id=>{const b=$(id);["pointerdown","focus","mouseover"].forEach(ev=>b?.addEventListener(ev,()=>{ensureFirebaseAuthReady().catch(()=>false)},{passive:true}));});
$("entry-auth-tab-login")?.addEventListener("click",()=>setEntryAuthTab("login"));
$("entry-auth-tab-register")?.addEventListener("click",()=>setEntryAuthTab("register"));
$("entry-auth-help-btn")?.addEventListener("click",()=>{if(lastAuthError)openAuthHelpModal(lastAuthError)});
$("entry-login-form")?.addEventListener("submit",e=>{
 e.preventDefault();
 performPasswordAuth({mode:"login",identifier:$("entry-login-id")?.value||"",password:$("entry-login-pass")?.value||"",submitBtn:$("entry-login-submit"),formEl:e.target,uiPrefix:"entry"});
});
$("entry-register-form")?.addEventListener("submit",e=>{
 e.preventDefault();
 performPasswordAuth({mode:"register",name:$("entry-reg-name")?.value||"",identifier:$("entry-reg-id")?.value||"",password:$("entry-reg-pass")?.value||"",submitBtn:$("entry-reg-submit"),formEl:e.target,uiPrefix:"entry"});
});
$("entry-login-theme-btn")?.addEventListener("click",()=>{
 theme=DESIGN_STYLE_ORDER[(DESIGN_STYLE_ORDER.indexOf(theme)+1)%DESIGN_STYLE_ORDER.length];
 applyTheme();
});
["entry-login-lang-btn","entry-shop-lang-btn"].forEach(id=>{
 $(id)?.addEventListener("click",()=>{
  language=language==="en"?"bn":"en";
  localStorage.setItem("sera-language",language);
  applyLanguage();
 });
});
$("entry-shop-logout-btn")?.addEventListener("click",()=>logoutBtn?.click());
window.__seraAppReady=true;document.getElementById("boot-loading-note")?.remove();
$("auth-help-close-btn")?.addEventListener("click",closeAuthHelpModal);
$("app-login-cancel-btn")?.addEventListener("click",cancelAppLoginHandoff);
$("auth-help-modal")?.addEventListener("click",e=>{if(e.target===$("auth-help-modal"))closeAuthHelpModal()});
$("auth-retry-popup-btn")?.addEventListener("click",()=>{closeAuthHelpModal();triggerGoogleLogin(false)});
$("auth-retry-redirect-btn")?.addEventListener("click",()=>{closeAuthHelpModal();triggerGoogleLogin(true)});
$("auth-use-email-btn")?.addEventListener("click",()=>{
 closeAuthHelpModal();
 if(document.body?.dataset?.entryStage==="login"){
  setEntryAuthTab("login");
  $("entry-login-id")?.focus();
 }else{
  openAuthModal("login");
  $("ws-login-id")?.focus();
 }
});
logoutBtn.addEventListener("click",async()=>{
 clearReturnRoute();
 const outHeaders=workspaceHeaders();
 setWorkspaceSessionToken("");
 workspaceUser=null;
 authMode="none";
 authInitialSettled=true;
 try{localStorage.removeItem("sera-static-ws-session")}catch{}
 try{await fetch("/api/auth/logout",{method:"POST",headers:outHeaders,credentials:"same-origin"})}catch{}
 if(auth){try{await signOut(auth)}catch{}}
 handleAuthState(null);
});
if(userPhoto){
 userPhoto.referrerPolicy="no-referrer";
 userPhoto.onerror=()=>{userPhoto.src=DEFAULT_AVATAR_SVG};
}

function parseBranchAndPageFromLocation(){
 if(/^\/customer\/?$/i.test(String(location.pathname||"")))return{branch:"",page:"customer"};
 const pathMatch=String(location.pathname||"").match(/^\/(studio|grocery)(?:\/([a-z0-9-]+))?\/?$/i);
 if(pathMatch){
  return{branch:pathMatch[1].toLowerCase(),page:(pathMatch[2]||"dashboard").toLowerCase()};
 }
 const hashPage=String(location.hash||"").replace(/^#/,"").toLowerCase();
 return{branch:"",page:hashPage};
}
// Deep-link/reload return route: a signed-in reload of /studio/due must
// not bounce login -> dashboard. Capture the protected route before any
// auth-restore watchdog can rewrite the URL to /login, carry it through
// the login screen as ?next= (and sessionStorage for Google redirect),
// then land back on that page once auth settles signed-in.
let pendingReturnRoute="";
const HUB_RETURN_ROUTES=new Set(["studio-hub","tools","online-tools","ai-studio","photo-studio","joint-photo","nid-scanner","a4-print-copy","ocr","gamma","datawrapper","cleanup","google-fonts","class-central","links","community","account","admin","doc-generator"]);
function validReturnRoute(route){
 const raw=String(route||"");
 const m=raw.match(/^\/(studio|grocery)\/([a-z0-9-]+)\/?([?#].*)?$/i);
 if(m)return "/"+m[1].toLowerCase()+"/"+m[2].toLowerCase()+(m[3]||"");
 const h=raw.match(/^\/([a-z0-9-]+)\/?([?#].*)?$/i);
 if(h&&HUB_RETURN_ROUTES.has(h[1].toLowerCase()))return "/"+h[1].toLowerCase()+(h[2]||"");
 return"";
}
function hubReturnRoute(){
 const ret=getReturnRoute();
 const m=ret.match(/^\/([a-z0-9-]+)/i);
 return m&&HUB_RETURN_ROUTES.has(m[1].toLowerCase())?ret:"";
}
function captureReturnRoute(){
 try{
  const fromPath=validReturnRoute((location.pathname||"")+(location.search||"")+(location.hash||""));
  const fromNext=validReturnRoute(new URLSearchParams(location.search||"").get("next")||"");
  const fromStore=validReturnRoute(sessionStorage.getItem("sera-return-route")||"");
  pendingReturnRoute=fromPath||fromNext||fromStore||"";
  if(pendingReturnRoute)sessionStorage.setItem("sera-return-route",pendingReturnRoute);
 }catch{}
 return pendingReturnRoute;
}
function getReturnRoute(){
 if(!pendingReturnRoute)captureReturnRoute();
 return pendingReturnRoute;
}
function clearReturnRoute(){
 pendingReturnRoute="";
 try{sessionStorage.removeItem("sera-return-route")}catch{}
}
function parseReturnRoute(){
 const m=getReturnRoute().match(/^\/(studio|grocery)\/([a-z0-9-]+)/i);
 return m?{branch:m[1].toLowerCase(),page:m[2].toLowerCase()}:{branch:"",page:""};
}
captureReturnRoute();
function getSavedShopType(uid){
 try{
  const perUser=uid?localStorage.getItem("sera-shop-type:"+uid):"";
  if(perUser==="studio"||perUser==="grocery")return perUser;
 }catch{}
 return"";
}
function setSavedShopType(uid,type){
 if(type!=="studio"&&type!=="grocery")return;
 try{
  if(uid)localStorage.setItem("sera-shop-type:"+uid,type);
  localStorage.setItem("sera-shop-type-last",type);
 }catch{}
}
function syncEntryUrl(stage,page="dashboard"){
 try{
  if(location.protocol==="file:")return;
  const search=location.search||"";
  if(/[?&](code|state|oobCode|apiKey)=/i.test(search)||location.pathname.startsWith("/__/auth/"))return;
  let nextPath="/login";
  let nextSearch=search;
  if(stage==="customer")nextPath="/customer";
  else if(stage==="shop-select")nextPath="/shop-select";
  else if(stage==="app"){
   const branch=currentShopType==="grocery"?"grocery":"studio";
   const target=page||activePageId||"dashboard";
   nextPath=`/${branch}/${target}`;
   // Landing in the app consumes the return route; drop ?next=.
   const params=new URLSearchParams(search);
   if(params.has("next")||params.has("signup")){params.delete("next");params.delete("signup");const qs=params.toString();nextSearch=qs?"?"+qs:"";}
  }else if(stage==="login"||stage==="shop-select"){
   // Preserve the protected deep link through the login screen instead
   // of silently dropping it (auth may still be restoring).
   const ret=getReturnRoute();
   if(ret){
    const params=new URLSearchParams(search);
    if(params.get("next")!==ret){params.set("next",ret);nextSearch="?"+params.toString();}
   }
  }
  if(location.pathname!==nextPath||location.search!==nextSearch){
   history.replaceState(null,"",nextPath+nextSearch+(stage==="app"?"":(location.hash||"")));
  }
 }catch{}
}
function setEntryStage(stage){
 currentEntryStage=stage;
 document.body.dataset.entryStage=stage;
 if(stage==="shop-select"&&currentUser){
  const nameEl=$("entry-shop-user-name");
  if(nameEl)nameEl.textContent=currentUser.displayName||currentUser.email||"";
 }
 syncEntryUrl(stage,activePageId||"dashboard");
}
function applyShopModeUi(type){
 const activeType=type==="grocery"?"grocery":"studio";
 currentShopType=activeType;
 document.body.dataset.shopType=activeType;
 document.querySelectorAll(".sidebar .nav-item[data-page], #mobile-app-drawer .mobile-drawer-item[data-page], #mobile-bottom-nav .mobile-bottom-tab[data-page]").forEach(el=>{
  const page=el.dataset.page;
  el.hidden=Boolean(page)&&!isPageAllowedInShop(page,activeType);
 });
 document.querySelectorAll("#mobile-quick-grid .mob-quick-tile[data-page]").forEach(el=>{
  const page=el.dataset.page;
  if(el.classList.contains("is-grocery-alt")){
   el.hidden=activeType!=="grocery";
  }else{
   el.hidden=Boolean(page)&&!isPageAllowedInShop(page,activeType);
  }
 });
 const titleText=t(activeType==="grocery"?"shopGroceryTitle":"shopStudioTitle");
 const sideStatus=$("sidebar-shop-status"),sideName=$("sidebar-shop-status-name"),lockedName=$("settings-shop-locked-name"),mobShopLbl=$("mobile-drawer-shop-label"),mobBrandSub=$("mobile-brand-shop-sub"),subAdminBtn=$("sub-open-admin-btn");
 if(sideStatus)sideStatus.hidden=!currentUser;
 if(sideName)sideName.textContent=titleText;
 if(lockedName)lockedName.textContent=titleText;
 if(mobShopLbl)mobShopLbl.textContent=titleText;
 if(mobBrandSub)mobBrandSub.textContent=titleText;
 if(subAdminBtn)subAdminBtn.hidden=!isAdminMenuVisible();
 const cloudTileLabel=$("dash-cloud-tile-label");
 if(cloudTileLabel){
  cloudTileLabel.textContent=isPageAllowedInShop("cloud",activeType)?t("fileUploadQuick"):t("bkash");
 }
 if(currentEntryStage==="app"&&activePageId&&!isPageAllowedInShop(activePageId,activeType)){
  showPage("dashboard");
 }else if(currentEntryStage==="app"){
  syncEntryUrl("app",activePageId||"dashboard");
 }
}
async function selectAndApplyShopType(type,{navigateDashboard=false,persist=true,announce=false}={}){
 const requestedType=type==="grocery"?"grocery":"studio";
 if(currentUser){
  try{await onlineSettingsReady}catch{}
 }
 const lockedType=(currentUser?.uid&&getSavedShopType(currentUser.uid))||dbShopTypeLoaded||currentShopType;
 if(lockedType==="studio"||lockedType==="grocery"){
  if(requestedType!==lockedType){
   showToast(t("shopModeCannotChange"),"error",3200);
  }
  applyShopModeUi(lockedType);
  if(currentUser){
   const hubRet=hubReturnRoute();
   if(hubRet){clearReturnRoute();location.replace(hubRet);return;}
   setEntryStage("app");
   const retPage=parseReturnRoute().page;
   if(retPage&&$("page-"+retPage)&&isPageAllowedInShop(retPage,lockedType)){clearReturnRoute();showPage(retPage);}
   else if(!activePageId||!isPageAllowedInShop(activePageId,lockedType))showPage("dashboard");
  }
  return;
 }
 dbShopTypeLoaded=requestedType;
 if(currentUser?.uid)setSavedShopType(currentUser.uid,requestedType);
 applyShopModeUi(requestedType);
 if(persist&&currentUser){
  saveBusinessSettings({shopType:requestedType}).catch(()=>{});
 }
 if(currentUser){
  const hubRet=hubReturnRoute();
  if(hubRet){clearReturnRoute();location.replace(hubRet);return;}
  setEntryStage("app");
  const retPage=parseReturnRoute().page;
  if(retPage&&$("page-"+retPage)&&isPageAllowedInShop(retPage,requestedType)){clearReturnRoute();showPage(retPage);}
  else if(navigateDashboard||!activePageId||!isPageAllowedInShop(activePageId,requestedType)){
   showPage("dashboard");
  }
 }
 if(announce){
  showToast(t(requestedType==="grocery"?"shopModeSwitchedGrocery":"shopModeSwitchedStudio"),"success",2800);
 }
}
document.querySelectorAll("[data-select-shop]").forEach(btn=>{
 btn.addEventListener("click",async()=>{
  const chosen=btn.dataset.selectShop==="grocery"?"grocery":"studio";
  const alreadyLocked=(currentUser?.uid&&getSavedShopType(currentUser.uid))||dbShopTypeLoaded||currentShopType;
  if(alreadyLocked==="studio"||alreadyLocked==="grocery"){
   await selectAndApplyShopType(alreadyLocked,{navigateDashboard:true,persist:false,announce:false});
   return;
  }
  const confirmed=await showConfirmDialog(t(chosen==="grocery"?"shopChoiceConfirmGrocery":"shopChoiceConfirmStudio"));
  if(!confirmed)return;
  await selectAndApplyShopType(chosen,{navigateDashboard:true,persist:true,announce:true});
 });
});

function syncAdminNavVisibility(){
 const allowAdmin=isAdminMenuVisible();
 document.querySelectorAll('.sidebar .nav-item[data-page="admin"], #mobile-app-drawer .mobile-drawer-item[data-page="admin"]').forEach(el=>{
  el.hidden=!allowAdmin;
 });
 const subAdminBtn=$("sub-open-admin-btn");
 if(subAdminBtn)subAdminBtn.hidden=!allowAdmin;
 if(!allowAdmin&&currentEntryStage==="app"&&activePageId==="admin"){
  showPage("dashboard");
 }
}
function fetchWithTimeout(url,opts={},ms=6000){
 const ctl=typeof AbortController!=="undefined"?new AbortController():null;
 const timer=ctl?setTimeout(()=>ctl.abort(),ms):null;
 return fetch(url,{...opts,...(ctl?{signal:ctl.signal}:{})}).finally(()=>{if(timer)clearTimeout(timer);});
}
function raceTimeout(promise,ms){
 return Promise.race([Promise.resolve(promise).catch(()=>{}),new Promise(r=>setTimeout(r,ms))]);
}
async function syncAdminAccess(user,seq){
 if(!user||user.workspaceAuth||user.emailVerified===false){
  isAdminAuthorized=false;
  syncAdminNavVisibility();
  return false;
 }
 try{
  const status=await adminApi("status");
  if(seq!==entryResolveSeq||currentUser!==user)return false;
  isAdminAuthorized=Boolean(status?.isAdminUser&&(status?.authenticated||status?.stepUpRequired));
 }catch{
  if(seq!==entryResolveSeq||currentUser!==user)return false;
  isAdminAuthorized=false;
 }
 syncAdminNavVisibility();
 return isAdminAuthorized;
}
async function syncGoogleAliasWithServer(fbUser,seq){
 if(!fbUser||fbUser.workspaceAuth||typeof fbUser.getIdToken!=="function")return;
 try{
  const token=await fbUser.getIdToken();
  const res=await fetchWithTimeout("/api/auth/sync-google",{
   method:"POST",
   headers:{"content-type":"application/json","x-requested-with":"fetch",authorization:"Bearer "+token},
   body:JSON.stringify({})
  },6000);
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data||seq!==entryResolveSeq||currentUser!==fbUser)return;
  if(data.linkedShopType==="studio"||data.linkedShopType==="grocery"){
   dbShopTypeLoaded=data.linkedShopType;
   setSavedShopType(fbUser.uid,data.linkedShopType);
  }
  const migratedDocs=Array.isArray(data.migratedDocs)?data.migratedDocs:[];
  if(migratedDocs.length&&db&&fbSetDoc&&fbDoc){
   for(const item of migratedDocs){
    try{
     const cleanData={...(item.data||{})};
     delete cleanData.id;
     if(item.coll==="onlineProducts")cleanData.ownerUid=fbUser.uid;
     else cleanData.uid=fbUser.uid;
     await fbSetDoc(fbDoc(db,item.coll,String(item.id)),cleanData,{merge:true});
    }catch(migErr){
     console.warn("Firestore migration doc skipped:",item.coll,migErr?.message||migErr);
    }
   }
   fetch("/api/auth/sync-google/ack",{
    method:"POST",
    headers:{"content-type":"application/json","x-requested-with":"fetch",authorization:"Bearer "+token},
    body:JSON.stringify({shopType:dbShopTypeLoaded||""})
   }).catch(()=>{});
  }else if((data.linkedShopType==="studio"||data.linkedShopType==="grocery")&&db&&fbGetDocs&&fbQuery&&fbCollection&&fbWhere&&fbAddDoc){
   try{
    const existingSnap=await fbGetDocs(fbQuery(fbCollection(db,"businessSettings"),fbWhere("uid","==",fbUser.uid)));
    if(existingSnap.empty){
     await fbAddDoc(fbCollection(db,"businessSettings"),{uid:fbUser.uid,shopType:data.linkedShopType,createdAt:new Date().toISOString()});
    }
   }catch{}
  }
 }catch(err){
  console.warn("Google alias sync deferred:",err?.message||err);
 }
}
function scheduleMirrorFirestoreSnapshotToWorkspace(){
 if(!currentUser||isWorkspaceMode()||typeof currentUser.getIdToken!=="function")return;
 if(snapshotMirrorTimer)clearTimeout(snapshotMirrorTimer);
 snapshotMirrorTimer=setTimeout(async()=>{
  if(!currentUser||isWorkspaceMode()||typeof currentUser.getIdToken!=="function")return;
  try{
   const token=await currentUser.getIdToken();
   const collections={
    products:(productsData||[]).slice(0,500),
    sales:(salesData||[]).slice(0,500),
    computerServices:(moduleData.computer||[]).slice(0,500),
    schoolStudents:(moduleData.schoolStudents||[]).slice(0,500),
    schoolFormQuestions:(moduleData.schoolQuestions||[]).slice(0,500),
    schoolDocuments:(moduleData.schoolDocs||[]).slice(0,500),
    printOrders:(moduleData.print||[]).slice(0,500),
    bkashTransactions:(moduleData.bkash||[]).slice(0,500),
    nagadTransactions:(moduleData.nagad||[]).slice(0,500),
    dueLedger:(moduleData.due||[]).slice(0,500)
   };
   const lockedShop=(currentUser?.uid&&getSavedShopType(currentUser.uid))||dbShopTypeLoaded||currentShopType;
   if(lockedShop==="studio"||lockedShop==="grocery"){
    collections.businessSettings=[{
     id:"settings_"+currentUser.uid,
     uid:currentUser.uid,
     businessName:$("business-name")?.value||"",
     businessPhone:$("business-phone")?.value||"",
     businessAddress:$("business-address")?.value||"",
     businessWhatsapp:$("business-whatsapp")?.value||"",
     businessHours:$("business-hours")?.value||"",
     facebookUrl:$("business-facebook")?.value||"",
     businessBkash:shopPaymentSettings.bkash||"",
     businessBkashType:shopPaymentSettings.bkashType||"Personal",
     businessNagad:shopPaymentSettings.nagad||"",
     businessNagadType:shopPaymentSettings.nagadType||"Personal",
     onlineEnabled:Boolean(onlineEnabled),
     onlineDistrict:onlineDistrict||"",
     shopType:lockedShop
    }];
   }
   await fetch("/api/workspace/sync-snapshot",{
    method:"POST",
    headers:{"content-type":"application/json","x-requested-with":"fetch",authorization:"Bearer "+token},
    body:JSON.stringify({collections})
   });
  }catch{}
 },1600);
}
async function resolveAuthenticatedEntry(user,seq){
 const returnLoc=parseReturnRoute();
 const parsedLoc=returnLoc.page?returnLoc:parseBranchAndPageFromLocation();
 let chosen=getSavedShopType(user.uid);
 // Parallel, capped waits: sequential alias+settings+data waits could
 // exceed the splash watchdog and leave a hidden booting screen.
 await raceTimeout(Promise.allSettled([googleAliasSyncReady,onlineSettingsReady,initialDataReady]),3000);
 if(seq!==entryResolveSeq||currentUser!==user)return;
 if(!chosen){
  if(seq!==entryResolveSeq||currentUser!==user)return;
  if(dbShopTypeLoaded==="studio"||dbShopTypeLoaded==="grocery"){
   chosen=dbShopTypeLoaded;
   setSavedShopType(user.uid,chosen);
  }
 }else{
  onlineSettingsReady.then(()=>{
   if(seq!==entryResolveSeq||currentUser!==user)return;
   if((dbShopTypeLoaded==="studio"||dbShopTypeLoaded==="grocery")&&dbShopTypeLoaded!==chosen){
    setSavedShopType(user.uid,dbShopTypeLoaded);
    applyShopModeUi(dbShopTypeLoaded);
   }
  }).catch(()=>{});
 }
 if(parsedLoc.page==="admin"){
  await raceTimeout(adminAccessReady,2500);
 }
 if(seq!==entryResolveSeq||currentUser!==user)return;
 if(chosen==="studio"||chosen==="grocery"){
  if(seq!==entryResolveSeq||currentUser!==user)return;
  const hubRet=hubReturnRoute();
  if(hubRet){clearReturnRoute();location.replace(hubRet);return;}
  applyShopModeUi(chosen);
  setEntryStage("app");
  const startPage=parsedLoc.page&&$("page-"+parsedLoc.page)&&isPageAllowedInShop(parsedLoc.page,chosen)?parsedLoc.page:"dashboard";
  const retHash=(getReturnRoute().match(/#.*$/)||[""])[0];
  clearReturnRoute();
  showPage(startPage);
  if(retHash&&startPage===parsedLoc.page){try{history.replaceState(null,"",location.pathname+location.search+retHash);}catch{}}
  dismissBootLoader();
  return;
 }
 setEntryStage("shop-select");
 dismissBootLoader();
}

const handleAuthState=user=>{
  const authKey=user?String(user.uid||user.email||"user")+":"+(user.workspaceAuth?"ws":"fb"):"none";
  if(authKey===lastAuthKey&&authInitialSettled&&!isCustomerMode())return;
  lastAuthKey=authKey;
  currentUser=user;
  const seq=++entryResolveSeq;
  dbShopTypeLoaded="";
  isAdminAuthorized=false;
  adminSessionToken="";
  adminOverviewCache=null;
  googleAliasSyncReady=Promise.resolve();
  document.body.classList.toggle("is-authed",Boolean(user));
  try{localStorage.setItem("sera-auth-hint",user?"1":"0");}catch{}
  if(isCustomerMode()){
   authInitialSettled=true;
   authMode=user?(user.workspaceAuth?"workspace":"firebase"):"none";
   setEntryStage("customer");
   dismissBootLoader();
   if(user){
    onlineSettingsReady=loadSettings().catch(()=>{});
    onlineSettingsReady.then(()=>loadCustomerPage()).catch(()=>loadCustomerPage());
   }else{
    loadCustomerPage();
   }
   return;
  }
  if($("mobile-drawer-user-text"))$("mobile-drawer-user-text").textContent=user?(user.displayName||user.email||"ইউজার"):t("login");
  if(user&&appLoginHandoff){
    // Cloud side of the app login handoff: stay on the login page until
    // the Google sign-in completes and sends the browser back to the app.
    authInitialSettled=true;
    authMode=user.workspaceAuth?"workspace":"firebase";
    applySignupEntryTab();
    setEntryStage("login");
    showAppLoginNotice();
    dismissBootLoader();
    return;
  }
  if(user){
    authInitialSettled=true;
    authMode=user.workspaceAuth?"workspace":"firebase";
    setInlineAuthError("",false);
    closeAuthHelpModal();
    closeAuthModal();
    loginBtn.classList.remove("is-highlight");
    loginBtn.style.display="none"; userProfile.style.display="flex"; userName.textContent=user.displayName||user.email||"ইউজার"; userPhoto.src=sanitizeImageUrl(user.photoURL)||DEFAULT_AVATAR_SVG;
    if(!user.workspaceAuth){
     googleAliasSyncReady=syncGoogleAliasWithServer(user,seq);
    }
    adminAccessReady=syncAdminAccess(user,seq);
    onlineSettingsReady=googleAliasSyncReady.then(()=>loadSettings()).catch(error=>{
     console.error("Could not load online settings:",error);
     settingsStatusKey="";
     if($("settings-status"))$("settings-status").textContent=t("onlineSettingsLoadError")+friendlyDataError(error);
     onlineEnabled=false;onlineDistrict="all";
    });
    initialDataReady=new Promise(r=>{resolveInitialData=r;});
    if(tableBody)tableBody.innerHTML=`<tr><td colspan="7" class="center">${t("dataLoading")}</td></tr>`;
    const dataGen=beginDataLoad();
    loadUserData(dataGen); loadAllModules(dataGen);
    loadSubscriptionStatus();
    loadAccountSecurity();
    if(activePageId==="online-products")loadOnlineProducts("all");
    resolveAuthenticatedEntry(user,seq).catch(()=>dismissBootLoader());
  }else{
    dataLoadGeneration++; if(dataRetryTimer){clearTimeout(dataRetryTimer);dataRetryTimer=null;}
    authMode="none";
    currentShopType="";
    adminAccessReady=Promise.resolve(false);
    syncAdminNavVisibility();
    const sideStatus=$("sidebar-shop-status");
    if(sideStatus)sideStatus.hidden=true;
    onlineEnabled=false;onlineDistrict="all";onlineSettingsReady=Promise.resolve();
    if(activePageId==="online-products")loadOnlineProducts("all");
    shopPaymentSettings={bkash:"",bkashType:"Personal",bkashVerified:false,bkashVerifiedAt:"",nagad:"",nagadType:"Personal",nagadVerified:false,nagadVerifiedAt:""};
    if($("business-bkash"))$("business-bkash").value="";
    if($("business-bkash-type"))$("business-bkash-type").value="Personal";
    if($("business-nagad"))$("business-nagad").value="";
    if($("business-nagad-type"))$("business-nagad-type").value="Personal";
    $("online-publish-enabled").checked=false;$("online-publish-district").value="all";$("online-publish-district").disabled=true;
    loginBtn.style.display="inline-flex"; userProfile.style.display="none"; tableBody.innerHTML=`<tr><td colspan="7" class="center">${t("loginToView")}</td></tr>`;
    moduleData={};salesData=[];renderSalesSummary([]);
    walletAccountingSettings={bkashOpening:0,bkashCommRate:4.1,nagadOpening:0,nagadCommRate:4.1};
    ["bkash","nagad"].forEach(p=>{
     if($(p+"-opening-input"))$(p+"-opening-input").value="0";
     if($(p+"-comm-rate-input"))$(p+"-comm-rate-input").value="4.1";
    });
    renderWalletVerificationState();
    refreshWalletLedgers();
    if($("total-due-val"))$("total-due-val").textContent="৳0";
    if($("mob-total-due-val"))$("mob-total-due-val").textContent="৳0";
    $("school-list").innerHTML="";$("school-questions-list").innerHTML="";$("school-custom-fields").innerHTML="";
    clearModuleListeners();
    loadSubscriptionStatus();
    if(typeof renderDashboardInsights==="function")renderDashboardInsights();
    if(authInitialSettled){
     applySignupEntryTab();
     setEntryStage("login");
     dismissBootLoader();
    }
  }
  if($("mobile-drawer-logout-btn"))$("mobile-drawer-logout-btn").hidden=!user;
  if($("page-cloud")?.classList.contains("active"))loadCloudStorage();
  if($("page-admin")?.classList.contains("active"))loadAdminPanel();
};
async function restoreWorkspaceSessionOnce(){
 try{
  const res=await fetchWithTimeout("/api/auth/me",{headers:workspaceHeaders(),credentials:"same-origin",cache:"no-store"},3000);
  const ct=res.headers.get("content-type")||"";
  const data=res.ok&&ct.includes("application/json")?await res.json().catch(()=>null):null;
  if(data&&data.authenticated&&data.user){
   staticHostMode=false;
   if(data.accessExpiresAt)workspaceAccessExpiresAt=Number(data.accessExpiresAt)||0;
   workspaceUser=data.user;
   if(!workspaceSessionToken){
    await refreshWorkspaceAccessToken();
   }
   if(!currentUser||currentUser.workspaceAuth){
    authMode="workspace";
    handleAuthState(workspaceUser);
   }
   return true;
  }
  if(data&&data.refreshAvailable){
   const refreshed=await refreshWorkspaceAccessToken();
   if(refreshed&&workspaceUser){
    staticHostMode=false;
    if(!currentUser||currentUser.workspaceAuth){
     authMode="workspace";
     handleAuthState(workspaceUser);
    }
    return true;
   }
  }
  if(res.ok&&data&&data.authenticated===false){
   setWorkspaceSessionToken("",0);
   return false;
  }
  if(res.status===404||res.status===405||res.status===501){
   staticHostMode=true;
   const saved=JSON.parse(localStorage.getItem("sera-static-ws-session")||"null");
   if(saved&&saved.uid){
    workspaceUser=saved;
    if(!currentUser||currentUser.workspaceAuth){
     authMode="workspace";
     handleAuthState(workspaceUser);
    }
    return true;
   }
  }
 }catch{
  if(navigator.onLine===false){
   staticHostMode=true;
   try{
    const saved=JSON.parse(localStorage.getItem("sera-static-ws-session")||"null");
    if(saved&&saved.uid){
     workspaceUser=saved;
     authMode="workspace";
     handleAuthState(workspaceUser);
     return true;
    }
   }catch{}
  }
 }
 return false;
}
function restoreWorkspaceSession(){
 if(restoreWorkspacePromise)return restoreWorkspacePromise;
 restoreWorkspacePromise=restoreWorkspaceSessionOnce().finally(()=>{restoreWorkspacePromise=null;});
 return restoreWorkspacePromise;
}
restoreWorkspaceSession().then(restored=>{
 if(restored)return;
 firebaseInitPromise.then(()=>{
  if(!auth&&!currentUser){
   authInitialSettled=true;
   handleAuthState(null);
  }
 });
});
setTimeout(()=>{
 if(!authInitialSettled&&!currentUser&&!auth){
  // Firebase may still be restoring a persisted session; only settle as
  // logged-out once init has finished without auth (handled above).
  firebaseInitPromise.then(()=>{
   if(!auth&&!currentUser){authInitialSettled=true;handleAuthState(null);}
  });
 }
},4000);

function requireLogin(){
 if(!currentUser){
  showToast(t("loginRequired"),"warning");
  openAuthModal("login");
  return false;
 }
 if(subscriptionState.locked){
  openSubPayModal(true);
  return false;
 }
 return true;
}
function convertBase64(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file)})}
async function compressImageDataUrl(raw){
 if(!raw||typeof raw!=="string")return"";
 if(raw.length<=650000||!raw.startsWith("data:image/"))return raw;
 return await new Promise((resolve,reject)=>{
  const imgEl=new Image();
  imgEl.onload=()=>{
   try{
    const maxDim=720;
    const scale=Math.min(1,maxDim/Math.max(imgEl.width||1,imgEl.height||1));
    const w=Math.max(1,Math.round((imgEl.width||1)*scale));
    const h=Math.max(1,Math.round((imgEl.height||1)*scale));
    const canvas=document.createElement("canvas");
    canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext("2d");
    if(!ctx){
     if(raw.length<=880000)return resolve(raw);
     return reject(new Error(t("imageTooLarge")));
    }
    ctx.drawImage(imgEl,0,0,w,h);
    let out=canvas.toDataURL("image/jpeg",0.82);
    if(out.length>820000)out=canvas.toDataURL("image/jpeg",0.65);
    if(out.length>880000)return reject(new Error(t("imageTooLarge")));
    resolve(out);
   }catch(err){reject(err)}
  };
  imgEl.onerror=()=>raw.length<=880000?resolve(raw):reject(new Error(t("imageTooLarge")));
  imgEl.src=raw;
 });
}
async function compressProductImage(file){
 const raw=await convertBase64(file);
 return await compressImageDataUrl(raw);
}
function onlineProductRef(uid,productId){return doc(db,"onlineProducts",`${uid}_${productId}`)}
function onlineProductData(product,uid,district){
 return{ownerUid:uid,sourceProductId:product.id,district,name:product.name||"",category:product.category||"",sellPrice:+product.sellPrice||0,stock:+product.stock||0,img:product.img||"",createdAt:product.createdAt||"",updatedAt:new Date().toISOString()};
}
async function publishOnlineProduct(product,options={}){
 const forcePublish=Boolean(options&&options.forcePublish);
 if(!onlineEnabled&&!forcePublish)return;
 const targetDistrict=onlineDistrict||"all";
 const batch=writeBatch(db);
 batch.set(onlineProductRef(currentUser.uid,product.id),onlineProductData(product,currentUser.uid,targetDistrict));
 await batch.commit();
}
async function deleteOnlineListings(uid){
 if(!uid)return;
 try{
  const snap=await getDocs(query(collection(db,"onlineProducts"),where("ownerUid","==",uid)));
  await Promise.all(snap.docs.map(d=>deleteDoc(doc(db,"onlineProducts",d.id)).catch(()=>{})));
 }catch{}
}
async function deleteOnlineListing(uid,productId){
 if(!uid||!productId)return;
 const directId=`${uid}_${productId}`;
 let deleted=false;
 try{await deleteDoc(doc(db,"onlineProducts",directId));deleted=true;}catch{}
 try{
  const snap=await getDocs(query(collection(db,"onlineProducts"),where("ownerUid","==",uid)));
  const matches=snap.docs.filter(d=>{const data=d.data()||{};return data.sourceProductId===productId||d.id===directId;});
  for(const m of matches){
   if(m.id!==directId||!deleted){try{await deleteDoc(doc(db,"onlineProducts",m.id));deleted=true;}catch{}}
  }
 }catch{}
 return deleted;
}
async function syncOnlineListings(uid,enabled,district){
 if(!enabled)return;
 if(!district)throw new Error(t("selectBusinessDistrict"));
 const snapshot=await getDocs(query(collection(db,"products"),where("uid","==",uid)));
 const products=snapshot.docs.map(item=>({id:item.id,...item.data()}));
 for(let index=0;index<products.length;index+=500){
  const batch=writeBatch(db);
  products.slice(index,index+500).forEach(product=>{
   batch.set(onlineProductRef(uid,product.id),onlineProductData(product,uid,district));
  });
  await batch.commit();
 }
}
async function saveBusinessSettings(data){
 const settingsQuery=query(collection(db,"businessSettings"),where("uid","==",currentUser.uid));
 const snapshot=await getDocs(settingsQuery);
 const existingData=snapshot.empty?null:snapshot.docs[0].data();
 const lockedShop=existingData&&["studio","grocery"].includes(existingData.shopType)?existingData.shopType:"";
 const value={...data,uid:currentUser.uid,publicShopId:ensurePublicShopId(existingData?.publicShopId||data.publicShopId)};
 if(lockedShop)value.shopType=lockedShop;
 if(snapshot.empty)await addDoc(collection(db,"businessSettings"),{...value,createdAt:new Date().toISOString()});
 else await updateDoc(snapshot.docs[0].ref,value);
 await mirrorPublicShopProfile({...(existingData||{}),...value});
 updateCustomerPageLink(currentUser.uid);
}

function setProductImagePreview(imgUrl){
 const wrap=$("p-image-preview-wrap"),imgEl=$("p-image-preview");
 if(!wrap||!imgEl)return;
 const safe=sanitizeImageUrl(imgUrl);
 if(safe){
  imgEl.src=safe;
  wrap.hidden=false;
 }else{
  imgEl.removeAttribute("src");
  wrap.hidden=true;
 }
}
function syncProductModalModeUi(isEdit){
 const title=$("product-modal-title"),imgLabel=$("p-image-label"),submitBtn=$("product-submit-btn");
 if(title){title.dataset.i18n=isEdit?"editProduct":"addNewProduct";title.textContent=t(title.dataset.i18n)}
 if(imgLabel){imgLabel.dataset.i18n=isEdit?"productImageEdit":"productImage";imgLabel.textContent=t(imgLabel.dataset.i18n)}
 if(submitBtn){submitBtn.dataset.i18n=isEdit?"saveChanges":"add";submitBtn.textContent=t(submitBtn.dataset.i18n)}
}
let publishOnlineFromModal=false,fromOnlineCardModal=false,fromOnlineCardSourceUid="",productTypeTouched=false,editingOnlineListing=null,forceOnlineSyncOnEdit=false;
function syncModalProductTypeAuto(){
 const typeSel=$("p-product-type");
 if(!typeSel||productTypeTouched)return;
 const detected=presetProductCategory||isElectronicsProduct({category:productCategoryInput?.value||"",name:$("p-name")?.value||""});
 typeSel.value=detected?"electronics":"general";
}
$("p-product-type")?.addEventListener("change",()=>{productTypeTouched=true});
productCategoryInput?.addEventListener("input",syncModalProductTypeAuto);
$("p-name")?.addEventListener("input",syncModalProductTypeAuto);
function openProductModal(category="",options={}){
 if(!requireLogin())return;
 editingProductId="";editingOnlineListing=null;forceOnlineSyncOnEdit=false;editingKeepImg="";editingClearImg=false;productTypeTouched=false;
 publishOnlineFromModal=Boolean(options&&options.publishOnline);
 fromOnlineCardModal=Boolean(options&&options.fromOnlineCard);
 fromOnlineCardSourceUid=String(options?.sourceOwnerUid||"");
 form.reset();
 const prefill=options&&options.prefill?options.prefill:null;
 if(prefill){
  if(prefill.name)$("p-name").value=String(prefill.name);
  if(prefill.category)$("p-category").value=String(prefill.category);
  if(prefill.sellPrice!==undefined&&prefill.sellPrice!=="")$("p-sell-price").value=prefill.sellPrice;
  if(prefill.img)editingKeepImg=String(prefill.img);
 }
 setProductImagePreview(editingKeepImg);
 presetProductCategory=category;
 productCategoryInput.readOnly=Boolean(category);
 if(category)productCategoryInput.value=category;
 const typeSel=$("p-product-type");
 if(typeSel){
  if(category)typeSel.value="electronics";
  else if(prefill?.productType==="electronics"||prefill?.productType==="general"){
   typeSel.value=prefill.productType;
   productTypeTouched=true;
  }else{
   typeSel.value=isElectronicsProduct({category:productCategoryInput.value,name:$("p-name").value})?"electronics":"general";
  }
 }
 syncProductModalModeUi(false);
 modal.style.display="flex";
}
function openEditProductModal(p,options={}){
 if(!requireLogin()||!p)return;
 editingProductId=p.id||"";
 editingOnlineListing=null;
 forceOnlineSyncOnEdit=Boolean(options&&options.forceOnlineSync);
 editingKeepImg=p.img||"";
 editingClearImg=false;
 publishOnlineFromModal=false;fromOnlineCardModal=false;fromOnlineCardSourceUid="";productTypeTouched=true;
 presetProductCategory="";
 form.reset();
 productCategoryInput.readOnly=false;
 $("p-name").value=p.name||"";
 $("p-category").value=p.category||"";
 $("p-barcode").value=p.barcode||"";
 $("p-stock").value=p.stock??0;
 $("p-buy-price").value=p.buyPrice??0;
 $("p-sell-price").value=p.sellPrice??0;
 if($("p-product-type"))$("p-product-type").value=isElectronicsProduct(p)?"electronics":"general";
 setProductImagePreview(editingKeepImg);
 syncProductModalModeUi(true);
 modal.style.display="flex";
}
function openEditOnlineListingModal(listing){
 if(!requireLogin()||!listing)return;
 if(!currentUser||listing.ownerUid!==currentUser.uid){
  alert(t("onlineUploaderOnlyError"));
  return;
 }
 editingProductId="";
 editingOnlineListing=listing;
 forceOnlineSyncOnEdit=false;
 editingKeepImg=listing.img||"";
 editingClearImg=false;
 publishOnlineFromModal=false;fromOnlineCardModal=false;fromOnlineCardSourceUid="";productTypeTouched=true;
 presetProductCategory="";
 form.reset();
 productCategoryInput.readOnly=false;
 $("p-name").value=listing.name||"";
 $("p-category").value=listing.category||"";
 $("p-barcode").value="";
 $("p-stock").value=Number.isFinite(Number(listing.stock))?Number(listing.stock):0;
 $("p-buy-price").value=0;
 $("p-sell-price").value=listing.sellPrice??0;
 if($("p-product-type"))$("p-product-type").value=isElectronicsProduct(listing)?"electronics":"general";
 setProductImagePreview(editingKeepImg);
 syncProductModalModeUi(true);
 modal.style.display="flex";
}
function closeProductModal(){
 modal.style.display="none";
 editingProductId="";editingOnlineListing=null;forceOnlineSyncOnEdit=false;editingKeepImg="";editingClearImg=false;presetProductCategory="";
 publishOnlineFromModal=false;fromOnlineCardModal=false;fromOnlineCardSourceUid="";productTypeTouched=false;
 productCategoryInput.readOnly=false;
 form.reset();
 setProductImagePreview("");
 syncProductModalModeUi(false);
}
$("p-image")?.addEventListener("change",async e=>{
 const file=e.target.files?.[0];
 if(!file){
  setProductImagePreview(!editingClearImg?editingKeepImg:"");
  return;
 }
 editingClearImg=false;
 try{
  const previewUrl=await compressProductImage(file);
  setProductImagePreview(previewUrl);
 }catch(err){
  e.target.value="";
  setProductImagePreview(!editingClearImg?editingKeepImg:"");
  alert(err?.message||t("imageTooLarge"));
 }
});
$("p-remove-image-btn")?.addEventListener("click",()=>{
 if($("p-image"))$("p-image").value="";
 editingKeepImg="";
 editingClearImg=true;
 setProductImagePreview("");
});
addBtn.onclick=()=>openProductModal();
document.querySelectorAll(".open-add").forEach(b=>b.onclick=()=>openProductModal(b.closest("#page-electronics")?"ইলেকট্রনিক্স":""));
$("online-add-product-btn")?.addEventListener("click",()=>openProductModal("",{publishOnline:true}));
closeModalBtn.onclick=closeProductModal;
window.addEventListener("click",e=>{if(e.target===modal)closeProductModal()});

form.addEventListener("submit",async e=>{
 e.preventDefault(); if(!requireLogin())return;
 const submitBtn=$("product-submit-btn");
 if(submitBtn)submitBtn.disabled=true;
 try{
  await onlineSettingsReady;
  const skipDuplicateOnlineCard=fromOnlineCardModal&&fromOnlineCardSourceUid===currentUser.uid;
  const shouldPublishOnline=!skipDuplicateOnlineCard&&(onlineEnabled||publishOnlineFromModal);
  const file=$("p-image").files[0];
  let img="";
  if(file)img=await compressProductImage(file);
  else if((editingProductId||editingOnlineListing||editingKeepImg)&&!editingClearImg)img=await compressImageDataUrl(editingKeepImg);
  const category=(presetProductCategory||productCategoryInput.value.trim()).slice(0,120),name=$("p-name").value.trim().slice(0,200);
  const barcode=normalizeBarcode($("p-barcode").value).slice(0,80);
  const stock=Math.max(0,+$("p-stock").value||0);
  const buyPrice=Math.max(0,+$("p-buy-price").value||0);
  const sellPrice=Math.max(0,+$("p-sell-price").value||0);
  const selectedType=$("p-product-type")?.value;
  const resolvedProductType=selectedType==="electronics"||selectedType==="general"?selectedType:(presetProductCategory||isElectronicsProduct({category,name})?"electronics":"general");
  if(editingOnlineListing){
   if(!currentUser||editingOnlineListing.ownerUid!==currentUser.uid)throw new Error(t("onlineUploaderOnlyError"));
   await updateDoc(doc(db,"onlineProducts",editingOnlineListing.id),{
    ownerUid:editingOnlineListing.ownerUid,
    sourceProductId:editingOnlineListing.sourceProductId||editingOnlineListing.id,
    district:"all",
    name,
    category,
    sellPrice,
    stock:Number.isFinite(Number(editingOnlineListing.stock))?Math.max(0,Number(editingOnlineListing.stock)):stock,
    img,
    createdAt:editingOnlineListing.createdAt||"",
    updatedAt:new Date().toISOString()
   });
   closeProductModal();
   if(activePageId==="online-products")loadOnlineProducts("all");
   showToast(t("productUpdated"),"success");
  }else if(editingProductId){
   const orig=productsData.find(x=>x.id===editingProductId);
   if(!orig)throw new Error("Product not found");
   if(barcode&&productsData.some(product=>product.id!==editingProductId&&normalizeBarcode(product.barcode)===barcode))return alert(t("barcodeDuplicate"));
   const updateFields={
    name,
    category,
    barcode,
    productType:resolvedProductType,
    stock,
    buyPrice,
    sellPrice,
    img
   };
   await updateDoc(doc(db,"products",editingProductId),updateFields);
   if(onlineEnabled||forceOnlineSyncOnEdit){
    try{await publishOnlineProduct({...orig,...updateFields,id:editingProductId},{forcePublish:forceOnlineSyncOnEdit})}
    catch(error){alert(t("onlinePublishError")+friendlyDataError(error))}
   }
   closeProductModal();
   if(activePageId==="online-products")loadOnlineProducts("all");
   showToast(t("productUpdated"),"success");
  }else{
   if(barcode&&productsData.some(product=>normalizeBarcode(product.barcode)===barcode))return alert(t("barcodeDuplicate"));
   const product={uid:currentUser.uid,name,category,barcode,productType:resolvedProductType,stock,buyPrice,sellPrice,img,createdAt:new Date().toISOString()};
   const added=await addDoc(collection(db,"products"),product);
   if(shouldPublishOnline){
    try{await publishOnlineProduct({id:added.id,...product},{forcePublish:publishOnlineFromModal})}
    catch(error){alert(t("onlinePublishError")+friendlyDataError(error))}
   }
   closeProductModal();
   if(activePageId==="online-products")loadOnlineProducts("all");
   showToast(t("productAdded"),"success");
  }
 }catch(e){alert(t("saveFailed")+e.message)}
 finally{if(submitBtn)submitBtn.disabled=false}
});

let dataLoadGeneration=0,dataRetryTimer=null,dataRetryAttempt=0,dataRetryToastShown=false;
const dataCollectionsOk=new Set(),dataFallbackTried=new Set();
function beginDataLoad(){
 dataLoadGeneration++; dataRetryAttempt=0; dataRetryToastShown=false;
 dataCollectionsOk.clear(); dataFallbackTried.clear();
 if(dataRetryTimer){clearTimeout(dataRetryTimer);dataRetryTimer=null;}
 return dataLoadGeneration;
}
function noteInitialSnapshot(coll){
 dataCollectionsOk.add(coll);
 if(dataCollectionsOk.has("products")&&dataCollectionsOk.has("sales")&&resolveInitialData){resolveInitialData();resolveInitialData=null;}
}
function applyCollectionDocs(coll,docs){
 if(coll==="products"){
  productsData=docs; renderDashboardTable(productsData); renderProductPages(); updateCategoryPages(); renderTotals();
  if(lastScannedBarcode){updateBarcodeInventoryResult(lastScannedBarcode);showProductPhotoSearch(lastScannedBarcode)}
  updateJarvisLiveBar();
 }else if(coll==="sales"){
  salesData=docs; renderSalesSummary(salesData); renderSalesHistory(salesData); refreshWalletLedgers();
 }else if(coll==="bkashTransactions"){
  moduleData.bkash=docs; renderAgent("bkash-list",moduleData.bkash,"bkashTransactions");
 }else if(coll==="nagadTransactions"){
  moduleData.nagad=docs; renderAgent("nagad-list",moduleData.nagad,"nagadTransactions");
 }else if(coll==="dueLedger"){
  moduleData.due=docs; renderDue(moduleData.due);
  const total=getDueLedgerTotalOutstanding();
  if($("total-due-val"))$("total-due-val").textContent="৳"+total;
  if($("mob-total-due-val"))$("mob-total-due-val").textContent="৳"+total;
  refreshWalletLedgers();
 }else if(coll==="schoolFormQuestions"){
  moduleData.schoolQuestions=docs; renderSchoolQuestions(); renderSchoolFormFields(); renderSchoolStudents();
 }else{
  moduleData[coll]=docs;
  if(coll==="schoolStudents")renderSchoolStudents();
  else if(coll==="computerServices")renderGeneric("computer-list",docs,coll,["name","details","type","qty","price","advance","dueAmount","status","paymentMethod"]);
  else if(coll==="printOrders")renderGeneric("print-list",docs,coll,["name","phone","type","qty","price","advance","dueAmount","status","paymentMethod"]);
  if(coll==="computerServices"||coll==="printOrders"||coll==="schoolStudents")refreshWalletLedgers();
 }
 if(typeof renderDashboardInsights==="function")renderDashboardInsights();
}
async function fetchMirrorDocs(coll){
 const headers=workspaceHeaders();
 if(currentUser&&typeof currentUser.getIdToken==="function"){
  try{headers.authorization="Bearer "+await currentUser.getIdToken();}catch{}
 }
 const res=await fetchWithTimeout(`/api/workspace/docs/${encodeURIComponent(coll)}?mine=1`,{headers,credentials:"same-origin",cache:"no-store"},8000);
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw new Error(data.error||"Mirror load failed");
 return Array.isArray(data.docs)?data.docs:[];
}
function scheduleDataRetry(gen){
 if(gen!==dataLoadGeneration||!currentUser||dataRetryTimer||dataRetryAttempt>=6)return;
 const delay=Math.min(60000,4000*Math.pow(2,dataRetryAttempt));
 dataRetryAttempt++;
 dataRetryTimer=setTimeout(()=>{
  dataRetryTimer=null;
  if(gen!==dataLoadGeneration||!currentUser)return;
  loadUserData(gen); loadAllModules(gen);
 },delay);
}
function friendlyDataError(error){
 const raw=String(error?.message||error||"");
 if(/missing or insufficient permissions|permission-denied|PERMISSION_DENIED/i.test(raw))return language==="en"?"This account does not have permission to read that data yet. Sign in with the shop owner account, verify the email if asked, then tap Retry.":"এই অ্যাকাউন্টে ওই তথ্য পড়ার অনুমতি এখনো নেই। দোকানের মালিক অ্যাকাউন্টে লগইন করুন, দরকার হলে ইমেইল যাচাই করুন, তারপর আবার চেষ্টা করুন।";
 if(/offline|network|failed to fetch/i.test(raw))return language==="en"?"Internet connection problem. Check the connection and tap Retry.":"ইন্টারনেট সংযোগে সমস্যা হয়েছে। সংযোগ দেখে আবার চেষ্টা করুন।";
 return language==="en"?"Could not load the data. Please tap Retry.":"তথ্য লোড করা যায়নি। আবার চেষ্টা করুন।";
}
function handleDataSubscriptionError(coll,error,gen){
 if(gen!==dataLoadGeneration||!currentUser)return;
 console.warn("Data subscription failed:",coll,error?.code||error?.message||error);
 dataCollectionsOk.delete(coll);
 const isPermission=/missing or insufficient permissions|permission-denied/i.test(String(error?.message||""));
 if(!isPermission&&!dataRetryToastShown){dataRetryToastShown=true;showToast(t("dataLoadRetry"),"warning",4200);}
 if(coll==="products"&&tableBody&&!productsData.length){
  tableBody.innerHTML=`<tr><td colspan="7" class="center"><div class="empty-state"><p>${escapeHtml(friendlyDataError(error))}</p><button type="button" class="small-btn btn-primary" data-retry-dashboard-products>আবার চেষ্টা করুন</button></div></td></tr>`;
 }
 {
  fetchMirrorDocs(coll).then(docs=>{
   if(gen!==dataLoadGeneration||!currentUser)return;
   if(docs.length||!(coll==="products"?productsData.length:coll==="sales"?salesData.length:(moduleData[coll]||[]).length)){
    applyCollectionDocs(coll,docs);
   }
   if(docs.length)noteInitialSnapshot(coll);
  }).catch(()=>{});
 }
 if(!isPermission)scheduleDataRetry(gen);
}
document.addEventListener("click",event=>{
 if(!event.target.closest?.("[data-retry-dashboard-products]"))return;
 dataRetryAttempt=0;dataFallbackTried.clear();dataRetryToastShown=false;
 if(currentUser)loadUserData();
});
function loadUserData(gen=dataLoadGeneration){
 const uid=currentUser?.uid; if(!uid)return;
 const qp=query(collection(db,"products"),where("uid","==",uid));
 if(unsubscribeProducts)unsubscribeProducts();
 unsubscribeProducts=onSnapshot(qp,snap=>{
  if(gen!==dataLoadGeneration||currentUser?.uid!==uid)return;
  noteInitialSnapshot("products");
  applyCollectionDocs("products",snap.docs.map(d=>({id:d.id,...d.data()})));
  scheduleMirrorFirestoreSnapshotToWorkspace();
 },err=>handleDataSubscriptionError("products",err,gen));
 const qs=query(collection(db,"sales"),where("uid","==",uid));
 if(unsubscribeSales)unsubscribeSales();
 unsubscribeSales=onSnapshot(qs,snap=>{
  if(gen!==dataLoadGeneration||currentUser?.uid!==uid)return;
  noteInitialSnapshot("sales");
  applyCollectionDocs("sales",snap.docs.map(d=>({id:d.id,...d.data()})));
  scheduleMirrorFirestoreSnapshotToWorkspace();
 },err=>handleDataSubscriptionError("sales",err,gen));
}
function renderDashboardTable(list){
 tableBody.innerHTML="";
 if(!list.length){tableBody.innerHTML=`<tr><td colspan="7" class="center">${t("noProducts")}</td></tr>`;return}
 list.slice(0,20).forEach(p=>tableBody.appendChild(productRow(p)));
}
function productRow(p){
 const tr=document.createElement("tr");
 tr.className="inv-product-row";
 const safeImg=safeProductImage(p);
 const safeId=escapeHtml(p.id);
 const photoMeta=escapeHtml([p.category||"",`৳${p.sellPrice??0}`].filter(Boolean).join(" · "));
 tr.innerHTML=`<td class="inv-col-img">${safeImg?`<img src="${escapeHtml(safeImg)}" class="product-img" alt="${escapeHtml(p.name||"")}" loading="lazy" decoding="async" data-photo-title="${escapeHtml(p.name||"")}" data-photo-meta="${photoMeta}">`:"<span class='inv-img-placeholder'><i class='fa-solid fa-box-open'></i></span>"}</td>
 <td class="inv-col-name"><strong>${escapeHtml(displayProductName(p.name))}</strong></td>
 <td class="inv-col-cat">${escapeHtml(p.category)}</td>
 <td class="inv-col-stock"><span class="inv-stock-pill"><span>${escapeHtml(p.stock)}</span> <span class="inv-stock-unit">${escapeHtml(t("unitCount"))}</span></span></td>
 <td class="inv-col-buy">৳${escapeHtml(p.buyPrice)}</td>
 <td class="inv-col-sell">৳${escapeHtml(p.sellPrice)}</td>
 <td class="inv-col-actions"><button type="button" class="mob-row-plus-btn" aria-label="${escapeHtml(t("action"))}" aria-expanded="false"><i class="fa-solid fa-plus"></i></button><div class="inv-action-group"><button type="button" class="small-btn edit-btn" data-id="${safeId}">${t("edit")}</button> <button type="button" class="small-btn success sell-btn" data-id="${safeId}">${t("sell")}</button> <button type="button" class="small-btn due-sale-btn" data-id="${safeId}">${t("dueShort")}</button> <button type="button" class="small-btn danger del-btn" data-id="${safeId}">${t("delete")}</button> <button type="button" class="small-btn stock-btn" data-id="${safeId}">${t("addStock")}</button> <button type="button" class="small-btn barcode-btn" data-id="${safeId}">${t("saveBarcode")}</button></div></td>`;
 return tr;
}
function renderTotals(){
 let stock=0,buy=0,sell=0;productsData.forEach(p=>{stock+=+p.stock||0;buy=(+p.buyPrice||0)*(+p.stock||0)+buy;sell=(+p.sellPrice||0)*(+p.stock||0)+sell});
 $("total-stock").innerHTML=`<strong>${stock}</strong>`;$("total-buy-price").innerHTML=`<strong>৳${buy}</strong>`;$("total-sell-price").innerHTML=`<strong>৳${sell}</strong>`;
 if(typeof renderDashboardInsights==="function")renderDashboardInsights();
}
 document.addEventListener("click",async e=>{
 const plusBtn=e.target.closest(".mob-row-plus-btn");
 if(plusBtn){
  e.preventDefault();
  e.stopPropagation();
  const row=plusBtn.closest("tr.inv-product-row");
  if(row){
   const opened=row.classList.toggle("is-actions-open");
   plusBtn.setAttribute("aria-expanded",opened?"true":"false");
  }
  return;
 }
 const button=e.target.closest(".edit-btn, .sell-btn, .due-sale-btn, .del-btn, .stock-btn, .barcode-btn");if(!button)return;
 const id=button.dataset.id;if(!id||!requireLogin())return;const p=productsData.find(x=>x.id===id);if(!p)return;
 try{
  if(button.classList.contains("edit-btn")){openEditProductModal(p);return}
  await onlineSettingsReady;
  if(button.classList.contains("barcode-btn")){
   const value=await showPromptDialog(t("barcodePrompt"),p.barcode||"",{title:t("saveBarcode")});
   if(value===null)return;
   const barcode=normalizeBarcode(value);
   if(!barcode)return alert(t("barcodeRequired"));
   if(productsData.some(product=>product.id!==id&&normalizeBarcode(product.barcode)===barcode))return alert(t("barcodeDuplicate"));
   await updateDoc(doc(db,"products",id),{barcode});
   return;
  }
  if(button.classList.contains("sell-btn")){if((+p.stock||0)<=0)return alert(t("stockEnded"));openSellModal(p,"cash");return}
  if(button.classList.contains("due-sale-btn")){if((+p.stock||0)<=0)return alert(t("stockEnded"));openSellModal(p,"due");return}
  if(button.classList.contains("del-btn")&&await showConfirmDialog(t("deleteProductPrompt"),{danger:true})){
   await deleteDoc(doc(db,"products",id));
   await deleteOnlineListing(currentUser.uid,id);
   if(activePageId==="online-products"){const df=$("online-district-filter");loadOnlineProducts(df?.value||"all");}
   showToast(language==="en"?"Product deleted and synced.":"পণ্য মুছে ফেলা হয়েছে এবং অনলাইন তালিকা সিঙ্ক হয়েছে।","success");
  }
  if(button.classList.contains("stock-btn")){
   const quantity=await showPromptDialog(t("stockPrompt"),"",{title:t("addStock")});
   if(quantity===null)return;
   const amount=Number(quantity);
   if(!Number.isFinite(amount)||amount<=0)return alert(t("invalidStock"));
   const stock=(+p.stock||0)+amount;
   await updateDoc(doc(db,"products",id),{stock});
   const localProduct=productsData.find(item=>item.id===id);
   if(localProduct)localProduct.stock=stock;
   p.stock=stock;
   renderProductPages();renderDashboardTable(productsData);renderDashboardInsights();
   showToast(language==="en"?`Stock updated: ${stock}`:`স্টক আপডেট হয়েছে: ${stock}`,"success");
   await publishOnlineProduct({...p,stock});
  }
 }catch(err){alert(t("actionFailed")+err.message)}
});
function normalizePaymentMethod(v){
 const s=String(v||"").trim().toLowerCase();
 if(s==="bkash")return"bkash";
 if(s==="nagad")return"nagad";
 if(s==="due")return"due";
 return"cash";
}
function paymentMethodLabel(method){
 const m=normalizePaymentMethod(method);
 return m==="bkash"?t("payBkash"):m==="nagad"?t("payNagad"):m==="due"?t("payDue"):t("payCash");
}
function renderPaymentBadgeHtml(method){
 const m=normalizePaymentMethod(method);
 return`<span class="payment-method-badge is-${m}">${escapeHtml(paymentMethodLabel(m))}</span>`;
}
function renderSalesSummary(list){
 let ms=0,mp=0,cashTotal=0,bkashTotal=0,nagadTotal=0;
 (list||[]).forEach(s=>{
  const sell=+s.sellPrice||0,profit=+s.profit||0;
  ms+=sell;mp+=profit;
  const method=normalizePaymentMethod(s.paymentMethod||"cash");
  if(method==="bkash")bkashTotal+=sell;
  else if(method==="nagad")nagadTotal+=sell;
  else if(method==="cash")cashTotal+=sell;
 });
 if($("total-sales-val"))$("total-sales-val").textContent="৳"+ms;
 if($("mob-total-sales-val"))$("mob-total-sales-val").textContent="৳"+ms;
 if($("total-profit-val"))$("total-profit-val").textContent="৳"+mp;
 if($("mob-total-profit-val"))$("mob-total-profit-val").textContent="৳"+mp;
 if($("sales-cash-val"))$("sales-cash-val").textContent="৳"+cashTotal;
 if($("mob-sales-cash-val"))$("mob-sales-cash-val").textContent="৳"+cashTotal;
 if($("sales-bkash-val"))$("sales-bkash-val").textContent="৳"+bkashTotal;
 if($("mob-sales-bkash-val"))$("mob-sales-bkash-val").textContent="৳"+bkashTotal;
 if($("sales-nagad-val"))$("sales-nagad-val").textContent="৳"+nagadTotal;
 if($("mob-sales-nagad-val"))$("mob-sales-nagad-val").textContent="৳"+nagadTotal;
}
async function recordWalletPayment({method,customerName,phone,amount,note,sourceColl="",sourceId=""}){
 const m=normalizePaymentMethod(method);
 if((m!=="bkash"&&m!=="nagad")||!currentUser||!(db||isWorkspaceMode())||!(+amount>0))return;
 const coll=m==="bkash"?"bkashTransactions":"nagadTransactions";
 const payload={
  uid:currentUser.uid,
  name:String(customerName||"").trim(),
  phone:cleanPhone(String(phone||"")),
  type:"payment",
  amount:+amount||0,
  note:String(note||"").trim(),
  createdAt:new Date().toISOString()
 };
 if(sourceColl)payload.sourceColl=String(sourceColl);
 if(sourceId)payload.sourceId=String(sourceId);
 await addDoc(collection(db,coll),payload);
}
function updateSellModalWalletInfo(){
 const label=$("sell-shop-wallet-label"),copyBtn=$("sell-copy-wallet-btn");
 if(!label||!copyBtn)return;
 if(selectedSellMethod!=="bkash"&&selectedSellMethod!=="nagad"){
  label.textContent="";copyBtn.hidden=true;return;
 }
 const isBkash=selectedSellMethod==="bkash";
 const number=isBkash?shopPaymentSettings.bkash:shopPaymentSettings.nagad;
 const type=isBkash?(shopPaymentSettings.bkashType||"Personal"):(shopPaymentSettings.nagadType||"Personal");
 if(number){
  label.textContent=`${t("shopPaymentLabel")}: ${number} (${type})`;
  copyBtn.hidden=false;
  copyBtn.dataset.number=number;
 }else{
  label.textContent=t("noPaymentNumberSet");
  copyBtn.hidden=true;
  copyBtn.dataset.number="";
 }
}
function updateSellModalTotal(){
 if(!activeSellProduct)return;
 const qty=Math.max(1,Math.floor(Number($("sell-qty")?.value)||1));
 const total=(+activeSellProduct.sellPrice||0)*qty;
 if($("sell-total-display"))$("sell-total-display").textContent="৳"+total;
}
function setSellMethod(method){
 selectedSellMethod=normalizePaymentMethod(method);
 document.querySelectorAll("#sell-method-grid .sell-method-btn").forEach(btn=>{
  btn.classList.toggle("active",btn.dataset.method===selectedSellMethod);
 });
 const walletBox=$("sell-wallet-box"),dueBox=$("sell-due-box"),dueName=$("sell-due-name");
 const isWallet=selectedSellMethod==="bkash"||selectedSellMethod==="nagad";
 const isDue=selectedSellMethod==="due";
 if(walletBox)walletBox.hidden=!isWallet;
 if($("sell-gateway-pay-btn"))$("sell-gateway-pay-btn").hidden=!isWallet;
 if(dueBox)dueBox.hidden=!isDue;
 if(dueName)dueName.required=isDue;
 updateSellModalWalletInfo();
}
$("sell-gateway-pay-btn")?.addEventListener("click",async()=>{
 await ensureFeatureScript("payment");
 if(!activeSellProduct)return;
 const qty=Math.max(1,Math.floor(Number($("sell-qty")?.value)||1));
 const amount=Math.round(((+activeSellProduct.sellPrice||0)*qty)*100)/100;
 if(amount<=0){showToast(t("invalidAmount")||"Invalid amount","warning");return}
 if($("sell-payment-modal"))$("sell-payment-modal").style.display="none";
 window.SeraPaymentGateway?.openProductCheckout?.({
  provider:selectedSellMethod==="nagad"?"nagad":"bkash",
  orderType:"product",
  itemTitle:`${activeSellProduct.name||"Product"} x${qty}`,
  quantity:qty,
  amount,
  sourceRefId:activeSellProduct.id||""
 });
});
function openSellModal(p,defaultMethod="cash"){
 activeSellProduct=p;
 if($("sell-product-name"))$("sell-product-name").textContent=p.name||"";
 if($("sell-product-meta"))$("sell-product-meta").textContent=`${t("stock")}: ${+p.stock||0} · ${t("sellPrice")}: ৳${+p.sellPrice||0}`;
 const qtyEl=$("sell-qty");
 if(qtyEl){qtyEl.value="1";qtyEl.max=String(Math.max(1,+p.stock||1))}
 if($("sell-wallet-phone"))$("sell-wallet-phone").value="";
 if($("sell-trx-id"))$("sell-trx-id").value="";
 if($("sell-due-name")){$("sell-due-name").value="";$("sell-due-name").dataset.autoFilled=""}
 if($("sell-due-phone"))$("sell-due-phone").value="";
 const initMethod=defaultMethod==="due"?"due":"cash";
 setSellMethod(initMethod);
 updateSellModalTotal();
 if($("sell-payment-modal"))$("sell-payment-modal").style.display="flex";
 if(initMethod==="due")setTimeout(()=>$("sell-due-name")?.focus(),40);
}
$("sell-due-phone")?.addEventListener("input",e=>{
 const norm=normalizeBdMobile(e.target.value);
 const nameEl=$("sell-due-name");
 if(norm&&nameEl&&(!nameEl.value.trim()||nameEl.dataset.autoFilled==="1")){
  const known=typeof lookupKnownCustomerName==="function"?lookupKnownCustomerName(norm):"";
  if(known){nameEl.value=known;nameEl.dataset.autoFilled="1"}
 }
});
$("sell-due-name")?.addEventListener("input",e=>{e.target.dataset.autoFilled=""});
function closeSellModal(){
 activeSellProduct=null;
 if($("sell-payment-modal"))$("sell-payment-modal").style.display="none";
}
async function completeProductSale(p,{quantity=1,paymentMethod="cash",customerPhone="",trxId="",dueCustomerName="",dueNote=""}={}){
 const qty=Math.floor(Number(quantity)||1);
 if(qty<=0||qty>(+p.stock||0))throw new Error(t("invalidSellQty"));
 const method=normalizePaymentMethod(paymentMethod);
 const cleanTrx=String(trxId||"").trim();
 const cleanCustPhone=cleanPhone(String(customerPhone||""));
 const cleanCustName=String(dueCustomerName||"").trim();
 const cleanDueNote=String(dueNote||"").trim();
 if(method==="due"&&!cleanCustName)throw new Error(t("dueNameRequired"));
 const stock=(+p.stock||0)-qty;
 const buyTotal=(+p.buyPrice||0)*qty;
 const sellTotal=(+p.sellPrice||0)*qty;
 const profit=((+p.sellPrice||0)-(+p.buyPrice||0))*qty;
 const now=new Date().toISOString();
 await updateDoc(doc(db,"products",p.id),{stock});
 const addedSale=await addDoc(collection(db,"sales"),{
  uid:currentUser.uid,productId:p.id,productName:p.name,quantity:qty,
  buyPrice:buyTotal,sellPrice:sellTotal,profit,
  paymentMethod:method,trxId:cleanTrx,customerPhone:cleanCustPhone,date:now
 });
 if(onlineEnabled){try{await publishOnlineProduct({...p,stock})}catch{}}
 if(method==="bkash"||method==="nagad"){
  await recordWalletPayment({
   method,customerName:cleanCustName||p.name,phone:cleanCustPhone,amount:sellTotal,
   note:`${p.name} x${qty}${cleanTrx?` · TrxID: ${cleanTrx}`:""}`,
   sourceColl:"sales",sourceId:addedSale?.id||""
  });
 }else if(method==="due"){
  const receiptNo=window.SeraDueLedger?.generateReceiptNo?window.SeraDueLedger.generateReceiptNo("due",now):`DUE-${Date.now()}`;
  await addDoc(collection(db,"dueLedger"),{
   uid:currentUser.uid,name:cleanCustName,phone:cleanCustPhone,
   amount:sellTotal,status:"due",entryType:"due",paymentMethod:"due",
   note:`${p.name} x${qty}${cleanDueNote?` · ${cleanDueNote}`:""}`,
   receiptNo,sourceColl:"sales",sourceId:addedSale?.id||"",createdAt:now
  });
 }
}
async function recordDueEntry({customerName="",phone="",amount=0,note="",sourceColl="manual",sourceId=""}={}){
 const cleanName=String(customerName||"").trim();
 const cleanAmt=Math.round((+amount||0)*100)/100;
 if(!currentUser||!(db||isWorkspaceMode())||!cleanName||cleanAmt<=0)return;
 const now=new Date().toISOString();
 const receiptNo=window.SeraDueLedger?.generateReceiptNo?window.SeraDueLedger.generateReceiptNo("due",now):`DUE-${Date.now()}`;
 await addDoc(collection(db,"dueLedger"),{
  uid:currentUser.uid,
  name:cleanName,
  phone:cleanPhone(String(phone||"")),
  amount:cleanAmt,
  status:"due",
  entryType:"due",
  paymentMethod:"due",
  note:String(note||"").trim(),
  receiptNo,
  sourceColl:String(sourceColl||"manual").slice(0,64),
  sourceId:String(sourceId||"").slice(0,128),
  createdAt:now
 });
}
let quickDueMode="product";
function getQuickDueEligibleProducts(filterText=""){
 const q=String(filterText||"").trim().toLowerCase();
 return (productsData||[]).filter(p=>(+p.stock||0)>0).filter(p=>{
  if(!q)return true;
  return `${p.name||""} ${p.category||""} ${p.barcode||""}`.toLowerCase().includes(q);
 });
}
function updateQuickDueProductPreview(){
 const sel=$("quick-due-product"),qtyEl=$("quick-due-qty"),totalEl=$("quick-due-product-total"),metaEl=$("quick-due-product-meta");
 if(!sel)return;
 const p=(productsData||[]).find(x=>x.id===sel.value);
 if(!p){
  if(totalEl)totalEl.textContent="৳0";
  if(metaEl)metaEl.textContent=t("quickDueNoStockProduct");
  return;
 }
 const maxStock=Math.max(1,Math.floor(+p.stock||1));
 if(qtyEl){
  qtyEl.max=String(maxStock);
  const cur=Math.max(1,Math.floor(Number(qtyEl.value)||1));
  if(cur>maxStock)qtyEl.value=String(maxStock);
 }
 const qty=Math.max(1,Math.floor(Number(qtyEl?.value)||1));
 const total=Math.round(((+p.sellPrice||0)*qty)*100)/100;
 if(totalEl)totalEl.textContent="৳"+total;
 if(metaEl)metaEl.textContent=`${t("stock")}: ${+p.stock||0} · ${t("sellPrice")}: ৳${+p.sellPrice||0}`;
}
function populateQuickDueProducts(filterText=""){
 const sel=$("quick-due-product");
 if(!sel)return;
 const prev=sel.value;
 const list=getQuickDueEligibleProducts(filterText);
 sel.innerHTML="";
 if(!list.length){
  const opt=document.createElement("option");
  opt.value="";
  opt.textContent=t("quickDueNoStockProduct");
  sel.appendChild(opt);
 }else{
  list.forEach(p=>{
   const opt=document.createElement("option");
   opt.value=p.id;
   opt.textContent=`${p.name||""} — ৳${+p.sellPrice||0} (${t("stock")}: ${+p.stock||0})`;
   sel.appendChild(opt);
  });
  if(prev&&list.some(x=>x.id===prev))sel.value=prev;
 }
 updateQuickDueProductPreview();
}
function setQuickDueMode(mode){
 quickDueMode=mode==="other"?"other":"product";
 document.querySelectorAll("#quick-due-tabs .quick-due-tab").forEach(btn=>{
  const active=btn.dataset.dueMode===quickDueMode;
  btn.classList.toggle("active",active);
  btn.setAttribute("aria-selected",active?"true":"false");
 });
 const prodBox=$("quick-due-product-fields"),otherBox=$("quick-due-other-fields"),amtEl=$("quick-due-amount"),qtyEl=$("quick-due-qty");
 if(prodBox)prodBox.hidden=quickDueMode!=="product";
 if(otherBox)otherBox.hidden=quickDueMode!=="other";
 if(amtEl)amtEl.required=quickDueMode==="other";
 if(qtyEl)qtyEl.required=quickDueMode==="product";
 if(quickDueMode==="product")updateQuickDueProductPreview();
}
function openQuickDueModal(defaultMode){
 if(!requireLogin())return;
 if($("quick-due-form"))$("quick-due-form").reset();
 if($("quick-due-name"))$("quick-due-name").dataset.autoFilled="";
 if($("quick-due-qty"))$("quick-due-qty").value="1";
 if($("quick-due-product-search"))$("quick-due-product-search").value="";
 populateQuickDueProducts("");
 const hasStock=getQuickDueEligibleProducts("").length>0;
 const targetMode=defaultMode||(hasStock?"product":"other");
 setQuickDueMode(targetMode);
 const modalEl=$("quick-due-modal");
 if(modalEl)modalEl.style.display="flex";
 setTimeout(()=>{
  if(targetMode==="other")$("quick-due-amount")?.focus();
  else $("quick-due-name")?.focus();
 },40);
}
function closeQuickDueModal(){
 const modalEl=$("quick-due-modal");
 if(modalEl)modalEl.style.display="none";
}
$("quick-due-tabs")?.addEventListener("click",e=>{
 const btn=e.target.closest(".quick-due-tab");
 if(btn)setQuickDueMode(btn.dataset.dueMode);
});
$("quick-due-product-search")?.addEventListener("input",e=>{
 populateQuickDueProducts(e.target.value||"");
});
$("quick-due-product")?.addEventListener("change",updateQuickDueProductPreview);
$("quick-due-qty")?.addEventListener("input",updateQuickDueProductPreview);
$("quick-due-phone")?.addEventListener("input",e=>{
 const norm=normalizeBdMobile(e.target.value);
 const nameEl=$("quick-due-name");
 if(norm&&nameEl&&(!nameEl.value.trim()||nameEl.dataset.autoFilled==="1")){
  const known=typeof lookupKnownCustomerName==="function"?lookupKnownCustomerName(norm):"";
  if(known){
   nameEl.value=known;
   nameEl.dataset.autoFilled="1";
  }
 }
});
$("quick-due-name")?.addEventListener("input",e=>{e.target.dataset.autoFilled=""});
$("quick-due-cancel-btn")?.addEventListener("click",closeQuickDueModal);
$("quick-due-close-x")?.addEventListener("click",closeQuickDueModal);
window.addEventListener("click",e=>{if(e.target===$("quick-due-modal"))closeQuickDueModal()});
$("quick-due-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 if(!requireLogin())return;
 const submitBtn=$("quick-due-submit-btn");
 if(submitBtn)submitBtn.disabled=true;
 try{
  await onlineSettingsReady;
  const custName=String($("quick-due-name")?.value||"").trim();
  const custPhone=cleanPhone($("quick-due-phone")?.value||"");
  const note=String($("quick-due-note")?.value||"").trim();
  if(!custName)throw new Error(t("dueNameRequired"));
  if(quickDueMode==="product"){
   const prodId=$("quick-due-product")?.value||"";
   const p=(productsData||[]).find(x=>x.id===prodId);
   if(!p)throw new Error(t("quickDueNoStockProduct"));
   const qty=Math.max(1,Math.floor(Number($("quick-due-qty")?.value)||1));
   await completeProductSale(p,{
    quantity:qty,
    paymentMethod:"due",
    customerPhone:custPhone,
    dueCustomerName:custName,
    dueNote:note
   });
  }else{
   const amount=+($("quick-due-amount")?.value||0);
   if(!(amount>0))throw new Error(t("invalidAmount"));
   await recordDueEntry({
    customerName:custName,
    phone:custPhone,
    amount,
    note:note||t("quickDueDefaultOtherNote")
   });
  }
  closeQuickDueModal();
  showToast(t("quickDueSavedMsg"),"success",3200);
 }catch(err){
  alert(t("actionFailed")+err.message);
 }finally{
  if(submitBtn)submitBtn.disabled=false;
 }
});
["top-quick-due-btn","dash-quick-due-btn","due-page-quick-product-btn"].forEach(id=>{
 $(id)?.addEventListener("click",()=>openQuickDueModal(id==="due-page-quick-product-btn"?"product":undefined));
});
$("sell-qty")?.addEventListener("input",updateSellModalTotal);
$("sell-method-grid")?.addEventListener("click",e=>{
 const btn=e.target.closest(".sell-method-btn");
 if(btn)setSellMethod(btn.dataset.method);
});
$("sell-copy-wallet-btn")?.addEventListener("click",async()=>{
 const btn=$("sell-copy-wallet-btn"),num=btn?.dataset.number;
 if(!num)return;
 await navigator.clipboard?.writeText(num).catch(()=>{});
 btn.textContent=t("copiedNumber");
 setTimeout(()=>{btn.textContent=t("copyNumber")},1400);
});
$("sell-cancel-btn")?.addEventListener("click",closeSellModal);
window.addEventListener("click",e=>{if(e.target===$("sell-payment-modal"))closeSellModal()});
$("sell-payment-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 if(!requireLogin()||!activeSellProduct)return;
 const btn=$("sell-confirm-btn");
 if(btn)btn.disabled=true;
 try{
  await onlineSettingsReady;
  const qty=Number($("sell-qty")?.value);
  const phone=selectedSellMethod==="due"?($("sell-due-phone")?.value||""):($("sell-wallet-phone")?.value||"");
  const trxId=$("sell-trx-id")?.value||"";
  const dueName=$("sell-due-name")?.value||"";
  await completeProductSale(activeSellProduct,{
   quantity:qty,paymentMethod:selectedSellMethod,customerPhone:phone,trxId,dueCustomerName:dueName
  });
  closeSellModal();
 }catch(err){
  alert(t("actionFailed")+err.message);
 }finally{
  if(btn)btn.disabled=false;
 }
});

function renderProductPages(searchQuery=activeGlobalSearchQuery){
 const q=String(searchQuery||"").trim().toLowerCase();
 const matchProduct=p=>!q||`${p.name||""} ${p.category||""} ${p.barcode||""}`.toLowerCase().includes(q);
 renderCards("all-products",productsData.filter(p=>!isElectronicsProduct(p)&&matchProduct(p)),q);
 renderCards("electronics-products",productsData.filter(p=>isElectronicsProduct(p)&&matchProduct(p)),q);
}
function isElectronicsProduct(product){
 if(product.productType==="electronics")return true;
 if(product.productType==="general")return false;
 return /electronics|ইলেকট্রনিক্স|electronic|টিভি|মোবাইল|ফ্রিজ|ইলেকট্রিক/i.test(`${product.category||""} ${product.name||""}`);
}
function renderCards(id,list,queryText=""){
 const box=$(id);if(!box)return;
 if(!list.length){
  if(queryText){
   box.innerHTML=`<div class="center" style="padding:18px 8px"><p style="margin:0 0 8px">${escapeHtml(t("searchNoMatch").replace("{q}",queryText))}</p><button type="button" class="small-btn clear-global-search-btn">${escapeHtml(t("clearSearchBtn"))}</button></div>`;
  }else{
   box.innerHTML=`<p class="center">${t("noData")}</p>`;
  }
  return;
 }
 box.innerHTML=`<table class="data-table"><thead><tr><th>${t("image")}</th><th>${t("name")}</th><th>${t("category")}</th><th>${t("stock")}</th><th>${t("buyPrice")}</th><th>${t("sellPrice")}</th><th>${t("action")}</th></tr></thead><tbody></tbody></table>`;
 const tb=box.querySelector("tbody");list.forEach(p=>tb.appendChild(productRow(p)));
}
function renderSalesHistory(list=salesData,searchQuery=activeGlobalSearchQuery){
 const box=$("sales-history-list");if(!box)return;
 const q=String(searchQuery||"").trim().toLowerCase();
 const sorted=[...(list||[])].sort((a,b)=>{
  const ta=Date.parse(a.date||a.createdAt||0)||0;
  const tb=Date.parse(b.date||b.createdAt||0)||0;
  return tb-ta;
 });
 const filtered=q?sorted.filter(s=>`${s.productName||""} ${s.paymentMethod||""} ${s.customerPhone||""} ${s.trxId||""}`.toLowerCase().includes(q)):sorted;
 if(!filtered.length){
  box.innerHTML=q
   ?`<div class="center" style="padding:14px 8px"><p style="margin:0 0 8px">${escapeHtml(t("searchNoMatch").replace("{q}",q))}</p><button type="button" class="small-btn clear-global-search-btn">${escapeHtml(t("clearSearchBtn"))}</button></div>`
   :`<table class="data-table"><thead><tr><th>${t("date")}</th><th>${t("name")}</th><th>${t("quantity")}</th><th>${t("paymentMethod")}</th><th>${t("sellPrice")}</th><th>${t("action")}</th></tr></thead><tbody><tr><td colspan="6" class="center">${escapeHtml(t("noSalesYet"))}</td></tr></tbody></table>`;
  return;
 }
 box.innerHTML=`<table class="data-table"><thead><tr><th>${t("date")}</th><th>${t("name")}</th><th>${t("quantity")}</th><th>${t("paymentMethod")}</th><th>${t("sellPrice")}</th><th>${language==="en"?"Profit":"লাভ"}</th><th>${t("action")}</th></tr></thead><tbody>${filtered.slice(0,100).map(s=>`<tr><td><span class="entry-date"><i class="fa-regular fa-calendar-days"></i> ${escapeHtml(formatDate(s.date||s.createdAt||""))}</span></td><td><strong>${escapeHtml(s.productName||"")}</strong>${s.customerPhone?`<span class="due-cust-sub">${escapeHtml(s.customerPhone)}</span>`:""}</td><td>${escapeHtml(s.quantity||1)}</td><td>${renderPaymentBadgeHtml(s.paymentMethod||"cash")}</td><td>৳${escapeHtml(s.sellPrice||0)}</td><td>৳${escapeHtml(s.profit||0)}</td><td><button type="button" class="small-btn danger sales-reverse-btn" data-sale-id="${escapeHtml(s.id)}"><i class="fa-solid fa-rotate-left"></i> ${escapeHtml(t("reverseSaleBtn"))}</button></td></tr>`).join("")}</tbody></table>`;
}
async function reverseProductSale(saleId){
 if(!requireLogin()||!saleId)return;
 const sale=(salesData||[]).find(s=>s.id===saleId);
 if(!sale)return;
 const msg=language==="en"
  ?`Delete/reverse sale of "${sale.productName}" (x${sale.quantity||1}, ৳${sale.sellPrice||0})? Stock will be restored.`
  :`"${sale.productName}" (x${sale.quantity||1}, ৳${sale.sellPrice||0}) বিক্রিটি মুছে রিভার্স করবেন? স্টক ফেরত যোগ হবে।`;
 if(!(await showConfirmDialog(msg,{danger:true})))return;
 try{
  const qty=Math.max(0,Number(sale.quantity)||0);
  if(sale.productId&&qty>0){
   const prod=(productsData||[]).find(p=>p.id===sale.productId);
   if(prod){
    const nextStock=(+prod.stock||0)+qty;
    await updateDoc(doc(db,"products",prod.id),{stock:nextStock});
    if(onlineEnabled){try{await publishOnlineProduct({...prod,stock:nextStock})}catch{}}
   }
  }
  await deleteDoc(doc(db,"sales",sale.id));
  const linkedColls=["dueLedger","bkashTransactions","nagadTransactions"];
  for(const coll of linkedColls){
   const localArr=coll==="dueLedger"?(moduleData.due||[]):(coll==="bkashTransactions"?(moduleData.bkash||[]):(moduleData.nagad||[]));
   const matches=localArr.filter(item=>item&&item.sourceColl==="sales"&&item.sourceId===sale.id);
   for(const m of matches){
    try{await deleteDoc(doc(db,coll,m.id))}catch{}
   }
  }
  showToast(language==="en"?"Sale reversed and stock restored.":"বিক্রি রিভার্স হয়েছে এবং স্টক ফেরত যোগ হয়েছে।","success");
 }catch(err){alert(t("actionFailed")+err.message)}
}
function updateCategoryPages(){renderProductPages()}

function clearModuleListeners(){
 [unsubscribeProducts,unsubscribeSales,unsubscribeDue,unsubscribeBkash,unsubscribeNagad,unsubscribeSchoolQuestions,unsubscribeSchoolDocuments,unsubscribeComputer,unsubscribeSchoolStudents,unsubscribePrintOrders].forEach(u=>{if(u)u()});
 unsubscribeProducts=unsubscribeSales=unsubscribeDue=unsubscribeBkash=unsubscribeNagad=unsubscribeSchoolQuestions=unsubscribeSchoolDocuments=unsubscribeComputer=unsubscribeSchoolStudents=unsubscribePrintOrders=null;
}

async function saveCollection(name,data){
 if(!requireLogin())return false;
 try{
  const ref=await addDoc(collection(db,name),{...data,uid:currentUser.uid,createdAt:new Date().toISOString()});
  return ref?.id||true;
 }catch(e){
  showToast(t("saveError")+(e?.message||"Permission error"),"error",5500);
  return false;
 }
}
function setFormSaving(form,on){
 const btn=form?.querySelector('button[type="submit"],button.btn-primary');
 if(!btn)return;
 btn.disabled=on;
 const span=btn.querySelector("span");
 if(!span)return;
 if(on){
  if(!btn.dataset.prevLabel)btn.dataset.prevLabel=span.textContent;
  span.textContent=language==="en"?"Saving...":"সেভ হচ্ছে...";
 }else if(btn.dataset.prevLabel){
  span.textContent=btn.dataset.prevLabel;
  delete btn.dataset.prevLabel;
 }
}
async function recordServicePayment({paymentMethod,total,advance,customerName,phone,note,sourceColl,sourceId}){
 const paidNow=advance>0?advance:(paymentMethod==="due"?0:total);
 if((paymentMethod==="bkash"||paymentMethod==="nagad")&&paidNow>0){
  try{await recordWalletPayment({method:paymentMethod,customerName,phone,amount:paidNow,note,sourceColl,sourceId})}catch{}
 }
 const remaining=Math.max(0,Math.round((total-paidNow)*100)/100);
 if(remaining>0){
  try{await recordDueEntry({customerName,phone,amount:remaining,note,sourceColl,sourceId})}catch{}
 }
}

$("computer-form").addEventListener("submit",async e=>{
 e.preventDefault();
 const pageBased=isPageBasedComputerService($("cs-name").value);
 const paymentMethod=normalizePaymentMethod($("cs-payment")?.value||"cash");
 const price=Math.max(0,+$("cs-price").value||0);
 const name=$("cs-name").value,details=$("cs-details").value;
 const advance=Math.min(Math.max(0,+$("cs-advance")?.value||0),price);
 const status=["pending","done","delivered"].includes($("cs-status")?.value)?$("cs-status").value:"pending";
 const dueAmount=Math.max(0,Math.round((price-advance)*100)/100);
 setFormSaving(e.target,true);
 try{
  const savedId=await saveCollection("computerServices",{name,type:pageBased?$("cs-color").value:"",qty:pageBased?(+$("cs-qty").value||1):1,details,price,advance,dueAmount,status,paymentMethod});
  if(!savedId)return;
  await recordServicePayment({paymentMethod,total:price,advance,customerName:String(details||name||"").trim()||name,phone:"",note:details?`${name} · ${details}`:name,sourceColl:"computerServices",sourceId:typeof savedId==="string"?savedId:""});
  e.target.reset();
  if($("cs-advance"))$("cs-advance").value="0";
  if($("cs-status"))$("cs-status").value="pending";
  updateComputerPrice();
  showToast(language==="en"?"Computer service saved!":"কম্পিউটার সার্ভিস সফলভাবে সেভ হয়েছে।","success",3200);
 }finally{setFormSaving(e.target,false);}
});
$("school-form").addEventListener("submit",async e=>{
 e.preventDefault();
 if(!requireLogin())return;
 const answers={};
 document.querySelectorAll("#school-custom-fields [data-question-id]").forEach(input=>{answers[input.dataset.questionId]=input.value.trim()});
 const schoolName=$("school-name").value.trim(),name=$("student-name").value.trim(),phone=cleanPhone($("student-phone").value),className=$("student-class").value,fee=Math.max(0,+$("student-fee").value||0);
 const paymentMethod=normalizePaymentMethod($("school-payment")?.value||"cash");
 const advance=Math.min(Math.max(0,+$("student-advance")?.value||0),fee);
 const status=["pending","done","delivered"].includes($("student-status")?.value)?$("student-status").value:"pending";
 const dueAmount=Math.max(0,Math.round((fee-advance)*100)/100);
 setFormSaving(e.target,true);
 try{
  const added=await addDoc(collection(db,"schoolStudents"),{uid:currentUser.uid,schoolName,name,phone,className,fee,advance,dueAmount,status,paymentMethod,answers,createdAt:new Date().toISOString()});
  await recordServicePayment({paymentMethod,total:fee,advance,customerName:name,phone,note:`${schoolName}${className?` (${className})`:""}`,sourceColl:"schoolStudents",sourceId:added?.id||""});
  e.target.reset();
  if($("student-advance"))$("student-advance").value="0";
  if($("student-status"))$("student-status").value="pending";
  showToast(language==="en"?"Student record saved!":"শিক্ষার্থীর তথ্য সফলভাবে সেভ হয়েছে।","success",3200);
 }catch(error){showToast(t("saveError")+(error?.message||"Permission error"),"error",5500)}
 finally{setFormSaving(e.target,false);}
});
$("school-question-form").addEventListener("submit",async e=>{
 e.preventDefault();if(!requireLogin())return;
 const question=$("school-question-input").value.trim();if(!question)return;
 try{await addDoc(collection(db,"schoolFormQuestions"),{uid:currentUser.uid,question,createdAt:new Date().toISOString()});e.target.reset()}
 catch(error){showToast(t("saveError")+(error?.message||"Error"),"error",5000)}
});
$("school-custom-fields").addEventListener("input",e=>{if(e.target.matches("[data-question-id]"))e.target.required=false});
$("print-form").addEventListener("submit",async e=>{
 e.preventDefault();
 const paymentMethod=normalizePaymentMethod($("print-payment")?.value||"cash");
 const name=$("print-name").value,phone=cleanPhone($("print-phone").value),type=$("print-type").value,qty=Math.max(0,+$("print-qty").value||1),price=Math.max(0,+$("print-price").value||0);
 const advance=Math.min(Math.max(0,+$("print-advance")?.value||0),price);
 const status=["pending","done","delivered"].includes($("print-status")?.value)?$("print-status").value:"pending";
 const dueAmount=Math.max(0,Math.round((price-advance)*100)/100);
 setFormSaving(e.target,true);
 try{
  const savedId=await saveCollection("printOrders",{name,phone,type,qty,price,advance,dueAmount,status,paymentMethod});
  if(!savedId)return;
  await recordServicePayment({paymentMethod,total:price,advance,customerName:name,phone,note:type||"Print",sourceColl:"printOrders",sourceId:typeof savedId==="string"?savedId:""});
  e.target.reset();
  if($("print-advance"))$("print-advance").value="0";
  if($("print-status"))$("print-status").value="pending";
  showToast(language==="en"?"Print order saved!":"কার্ড/ফটো প্রিন্ট অর্ডার সফলভাবে সেভ হয়েছে।","success",3200);
 }finally{setFormSaving(e.target,false);}
});

["bkash","nagad"].forEach(prefix=>{
 $(prefix+"-type")?.addEventListener("change",e=>{
  const phoneEl=$(prefix+"-phone");
  if(phoneEl)phoneEl.required=e.target.value!=="float";
  if(typeof updateWalletFormPreview==="function")updateWalletFormPreview(prefix);
 });
 $(prefix+"-amount")?.addEventListener("input",()=>{
  if(typeof updateWalletFormPreview==="function")updateWalletFormPreview(prefix);
 });
 $(prefix+"-phone")?.addEventListener("input",e=>{
  const norm=normalizeBdMobile(e.target.value);
  const nameEl=$(prefix+"-name");
  if(norm&&nameEl&&(!nameEl.value.trim()||nameEl.dataset.autoFilled==="1")){
   const known=typeof lookupKnownCustomerName==="function"?lookupKnownCustomerName(norm):"";
   if(known){
    nameEl.value=known;
    nameEl.dataset.autoFilled="1";
   }
  }
 });
 $(prefix+"-name")?.addEventListener("input",e=>{
  e.target.dataset.autoFilled="";
 });
});
$("bkash-form").addEventListener("submit",e=>{
 e.preventDefault();
 const txType=$("bkash-type").value;
 const name=$("bkash-name").value.trim()||(txType==="float"?t("walletBalanceLoad"):"");
 saveCollection("bkashTransactions",{name,phone:cleanPhone($("bkash-phone").value),type:txType,amount:+$("bkash-amount").value||0,note:$("bkash-note").value}).then(ok=>{
  if(ok){
   e.target.reset();
   if($("bkash-name"))$("bkash-name").dataset.autoFilled="";
   if($("bkash-phone"))$("bkash-phone").required=true;
   if(typeof updateWalletFormPreview==="function")updateWalletFormPreview("bkash");
  }
 });
});
$("nagad-form").addEventListener("submit",e=>{
 e.preventDefault();
 const txType=$("nagad-type").value;
 const name=$("nagad-name").value.trim()||(txType==="float"?t("walletBalanceLoad"):"");
 saveCollection("nagadTransactions",{name,phone:cleanPhone($("nagad-phone").value),type:txType,amount:+$("nagad-amount").value||0,note:$("nagad-note").value}).then(ok=>{
  if(ok){
   e.target.reset();
   if($("nagad-name"))$("nagad-name").dataset.autoFilled="";
   if($("nagad-phone"))$("nagad-phone").required=true;
   if(typeof updateWalletFormPreview==="function")updateWalletFormPreview("nagad");
  }
 });
});
function syncDueFormMethodVisibility(){
 const isPayment=$("due-status")?.value==="paid";
 const paySel=$("due-payment");
 if(paySel){paySel.hidden=false;paySel.disabled=!isPayment;paySel.title=isPayment?"":"টাকা জমা (পেমেন্ট) বাছলে এই ঘর চালু হবে";paySel.closest(".form-field")?.classList.toggle("is-disabled",!isPayment);}
}
$("due-status")?.addEventListener("change",syncDueFormMethodVisibility);
$("due-phone")?.addEventListener("input",e=>{
 const norm=normalizeBdMobile(e.target.value);
 const nameEl=$("due-name");
 if(norm&&nameEl&&(!nameEl.value.trim()||nameEl.dataset.autoFilled==="1")){
  const known=typeof lookupKnownCustomerName==="function"?lookupKnownCustomerName(norm):"";
  if(known){nameEl.value=known;nameEl.dataset.autoFilled="1";}
 }
});
$("due-name")?.addEventListener("input",e=>{e.target.dataset.autoFilled=""});
syncDueFormMethodVisibility();
if($("due-date-input")&&!$("due-date-input").value)$("due-date-input").value=toLocalDateTimeValue(new Date());
$("due-form").addEventListener("submit",async e=>{
 e.preventDefault();
 if(!requireLogin())return;
 const isPayment=$("due-status").value==="paid";
 const payMethod=isPayment?normalizePaymentMethod($("due-payment")?.value||"cash"):"due";
 const name=String($("due-name").value||"").trim();
 const phone=cleanPhone($("due-phone").value||"");
 const amount=Math.round((+$("due-amount").value||0)*100)/100;
 const note=String($("due-note").value||"").trim();
 if(!name){showToast(t("dueNameRequired"),"warning");return;}
 if(!(amount>0)){showToast(t("invalidAmount"),"warning");return;}
 const dateRaw=$("due-date-input")?.value||"";
 const isoTime=dateRaw?new Date(dateRaw).toISOString():new Date().toISOString();
 const safeIso=Number.isNaN(Date.parse(isoTime))?new Date().toISOString():isoTime;
 const receiptNo=window.SeraDueLedger?.generateReceiptNo?window.SeraDueLedger.generateReceiptNo(isPayment?"payment":"due",safeIso):`${isPayment?"PAY":"DUE"}-${Date.now()}`;
 const payload={
  name,phone,amount,
  status:isPayment?"paid":"due",
  entryType:isPayment?"payment":"due",
  paymentMethod:payMethod,
  note,receiptNo,
  sourceColl:isPayment?"duePayment":"manual",
  sourceId:""
 };
 if(isPayment)payload.paidAt=safeIso;
 try{
  const ref=await addDoc(collection(db,"dueLedger"),{...payload,uid:currentUser.uid,createdAt:safeIso});
  const savedId=ref?.id||"";
  if(isPayment&&(payMethod==="bkash"||payMethod==="nagad")){
   try{await recordWalletPayment({method:payMethod,customerName:name,phone,amount,note:note||"Due paid",sourceColl:"dueLedger",sourceId:savedId})}catch{}
  }
  e.target.reset();
  if($("due-date-input"))$("due-date-input").value=toLocalDateTimeValue(new Date());
  if($("due-name"))$("due-name").dataset.autoFilled="";
  syncDueFormMethodVisibility();
  showToast(isPayment?`${name} — ${t("duePaymentSaved")} (৳${amount})`:`${name} — ${t("quickDueSavedMsg")} (৳${amount})`,"success",3200);
 }catch(err){alert(t("saveError")+err.message)}
});

function loadAllModules(gen=dataLoadGeneration){
 const uid=currentUser?.uid; if(!uid)return;
 if(unsubscribeComputer)unsubscribeComputer();
 if(unsubscribeSchoolStudents)unsubscribeSchoolStudents();
 if(unsubscribePrintOrders)unsubscribePrintOrders();
 unsubscribeComputer=listenAndRender("computerServices","computer-list",["name","details","type","qty","price","advance","dueAmount","status","paymentMethod"],gen,uid);
 unsubscribeSchoolStudents=listenAndRender("schoolStudents","school-list",["schoolName","name","phone","className","fee"],gen,uid);
 unsubscribePrintOrders=listenAndRender("printOrders","print-list",["name","phone","type","qty","price","advance","dueAmount","status","paymentMethod"],gen,uid);
 if(unsubscribeBkash)unsubscribeBkash(); if(unsubscribeNagad)unsubscribeNagad(); if(unsubscribeDue)unsubscribeDue();
 if(unsubscribeSchoolQuestions)unsubscribeSchoolQuestions();if(unsubscribeSchoolDocuments)unsubscribeSchoolDocuments();
 const snapDocs=s=>s.docs.map(d=>({id:d.id,...d.data()}));
 const guard=()=>gen===dataLoadGeneration&&currentUser?.uid===uid;
 unsubscribeSchoolQuestions=onSnapshot(query(collection(db,"schoolFormQuestions"),where("uid","==",uid)),snapshot=>{
  if(!guard())return; dataCollectionsOk.add("schoolFormQuestions"); applyCollectionDocs("schoolFormQuestions",snapDocs(snapshot));
 },err=>handleDataSubscriptionError("schoolFormQuestions",err,gen));
 unsubscribeSchoolDocuments=null;
 const qB=query(collection(db,"bkashTransactions"),where("uid","==",uid));
 unsubscribeBkash=onSnapshot(qB,s=>{if(!guard())return;dataCollectionsOk.add("bkashTransactions");applyCollectionDocs("bkashTransactions",snapDocs(s));},err=>handleDataSubscriptionError("bkashTransactions",err,gen));
 const qN=query(collection(db,"nagadTransactions"),where("uid","==",uid));
 unsubscribeNagad=onSnapshot(qN,s=>{if(!guard())return;dataCollectionsOk.add("nagadTransactions");applyCollectionDocs("nagadTransactions",snapDocs(s));},err=>handleDataSubscriptionError("nagadTransactions",err,gen));
 const qD=query(collection(db,"dueLedger"),where("uid","==",uid));
 unsubscribeDue=onSnapshot(qD,s=>{if(!guard())return;dataCollectionsOk.add("dueLedger");applyCollectionDocs("dueLedger",snapDocs(s));},err=>handleDataSubscriptionError("dueLedger",err,gen));
}
function listenAndRender(coll,id,fields,gen=dataLoadGeneration,uid=currentUser?.uid){
 const q=query(collection(db,coll),where("uid","==",uid));
 return onSnapshot(q,s=>{
  if(gen!==dataLoadGeneration||currentUser?.uid!==uid)return;
  dataCollectionsOk.add(coll);
  applyCollectionDocs(coll,s.docs.map(d=>({id:d.id,...d.data()})));
 },err=>handleDataSubscriptionError(coll,err,gen));
}
function renderCachedModules(){
 if(moduleData.computerServices)renderGeneric("computer-list",moduleData.computerServices,"computerServices",["name","details","type","qty","price","advance","dueAmount","status","paymentMethod"]);
 if(moduleData.schoolStudents)renderSchoolStudents();
 if(moduleData.schoolQuestions){renderSchoolQuestions();renderSchoolFormFields()}
 if(moduleData.printOrders)renderGeneric("print-list",moduleData.printOrders,"printOrders",["name","phone","type","qty","price","advance","dueAmount","status","paymentMethod"]);
 refreshWalletLedgers();
 if(moduleData.due)renderDue(moduleData.due);
}
function renderSchoolFormFields(){
 const box=$("school-custom-fields");box.innerHTML="";
 (moduleData.schoolQuestions||[]).forEach(item=>{
  const input=document.createElement("input");input.dataset.questionId=item.id;input.placeholder=item.question;input.setAttribute("aria-label",item.question);box.appendChild(input);
 });
}
function renderSchoolQuestions(){
 const box=$("school-questions-list"),questions=moduleData.schoolQuestions||[];
 if(!questions.length){box.innerHTML=`<p class="center">${t("noRecords")}</p>`;return}
 box.innerHTML=`<ul>${questions.map(q=>`<li>${escapeHtml(q.question)} <button type="button" class="small-btn danger" data-school-question-id="${escapeHtml(q.id)}">${t("removeQuestion")}</button></li>`).join("")}</ul>`;
}
function renderSchoolStudents(){
 const questions=moduleData.schoolQuestions||[],students=moduleData.schoolStudents||[],box=$("school-list");
 const fields=[["schoolName",t("schoolName")],["name",t("studentName")],["phone",t("phone")],["className",t("class")],["fee",t("fee")],["advance",t("advanceAmount")],["dueAmount",t("dueAmount")],["status",t("orderStatus")],...questions.map(q=>[q.id,q.question])];
 if(!students.length){box.innerHTML=`<table class="data-table"><thead><tr>${fields.map(([,lbl])=>`<th>${escapeHtml(lbl)}</th>`).join("")}<th>${t("action")}</th></tr></thead><tbody><tr><td colspan="${fields.length+1}" class="center">${escapeHtml(t("noRecords"))} · <span class="hint">${escapeHtml(t("emptyActionsHint"))}</span></td></tr></tbody></table>`;return}
 box.innerHTML=`<table class="data-table"><thead><tr>${fields.map(([,lbl])=>`<th>${escapeHtml(lbl)}</th>`).join("")}<th>${t("action")}</th></tr></thead><tbody>${students.map(student=>{
  const fee=Math.max(0,+student.fee||0);
  const adv=Math.max(0,+student.advance||0);
  const due=student.dueAmount!=null?Math.max(0,+student.dueAmount||0):Math.max(0,fee-adv);
  return `<tr>
   <td>${escapeHtml(student.schoolName||"")}</td>
   <td>${escapeHtml(student.name||"")}</td>
   <td>${escapeHtml(student.phone||"")}</td>
   <td>${escapeHtml(student.className||"")}</td>
   <td>৳${fee}</td>
   <td>৳${adv}</td>
   <td><strong style="color:${due>0?"#dc2626":"#16a34a"}">৳${due}</strong></td>
   <td>${renderStatusSelectHtml("schoolStudents",student.id,student.status)}</td>
   ${questions.map(q=>`<td>${escapeHtml(student.answers?.[q.id]||"")}</td>`).join("")}
   <td><div class="due-row-actions">
    <button type="button" class="small-btn primary-soft record-edit-btn" data-edit-coll="schoolStudents" data-edit-id="${escapeHtml(student.id)}"><i class="fa-solid fa-pen"></i> ${escapeHtml(t("editRecordBtn"))}</button>
    <button type="button" class="small-btn primary receipt-print-btn" data-receipt-coll="schoolStudents" data-receipt-id="${escapeHtml(student.id)}"><i class="fa-solid fa-print"></i> ${escapeHtml(t("printReceipt"))}</button>
    <button type="button" class="small-btn btn-secondary receipt-download-btn" data-receipt-coll="schoolStudents" data-receipt-id="${escapeHtml(student.id)}"><i class="fa-solid fa-download"></i> ${language==="en"?"Receipt":"রসিদ"}</button>
    <button type="button" class="small-btn danger" data-coll="schoolStudents" data-id="${escapeHtml(student.id)}">${t("delete")}</button>
   </div></td>
  </tr>`;
 }).join("")}</tbody></table>`;
}
function renderGeneric(id,a,coll,fields){
 const box=$(id);if(!box)return;
 const isServiceCol=["computerServices","printOrders"].includes(coll);
 if(!a.length){box.innerHTML=`<table class="data-table"><thead><tr>${fields.map(f=>`<th>${escapeHtml(label(f,coll))}</th>`).join("")}<th>${t("action")}</th></tr></thead><tbody><tr><td colspan="${fields.length+1}" class="center">${escapeHtml(t("noRecords"))} · <span class="hint">${escapeHtml(t("emptyActionsHint"))}</span></td></tr></tbody></table>`;return}
 box.innerHTML=`<table class="data-table"><thead><tr>${fields.map(f=>`<th>${escapeHtml(label(f,coll))}</th>`).join("")}<th>${t("action")}</th></tr></thead><tbody>${a.map(x=>{
  const due=x.dueAmount!=null?Math.max(0,+x.dueAmount||0):Math.max(0,(Number(x.price??x.fee)||0)-(Number(x.advance)||0));
  return `<tr>${fields.map(f=>f==="paymentMethod"?`<td>${renderPaymentBadgeHtml(x.paymentMethod||"cash")}</td>`:f==="status"?`<td>${renderStatusSelectHtml(coll,x.id,x.status)}</td>`:f==="dueAmount"?`<td><strong style="color:${due>0?"#dc2626":"#16a34a"}">৳${due}</strong></td>`:`<td>${escapeHtml(coll==="computerServices"&&f==="type"?(x.type==="color"?t("color"):x.type==="bw"?t("bw"):x.type==="non"?t("non"):x[f]??""):x[f]??"")}</td>`).join("")}<td><div class="due-row-actions">
   <button type="button" class="small-btn primary-soft record-edit-btn" data-edit-coll="${escapeHtml(coll)}" data-edit-id="${escapeHtml(x.id)}"><i class="fa-solid fa-pen"></i> ${escapeHtml(t("editRecordBtn"))}</button>
   ${isServiceCol?`<button type="button" class="small-btn primary receipt-print-btn" data-receipt-coll="${escapeHtml(coll)}" data-receipt-id="${escapeHtml(x.id)}"><i class="fa-solid fa-print"></i> ${escapeHtml(t("printReceipt"))}</button><button type="button" class="small-btn btn-secondary receipt-download-btn" data-receipt-coll="${escapeHtml(coll)}" data-receipt-id="${escapeHtml(x.id)}"><i class="fa-solid fa-download"></i> ${language==="en"?"Receipt":"রসিদ"}</button>`:""}
   <button type="button" class="small-btn danger" data-coll="${escapeHtml(coll)}" data-id="${escapeHtml(x.id)}">${t("delete")}</button>
  </div></td></tr>`;
 }).join("")}</tbody></table>`;
}

function walletSourceLabel(src){
 return src==="sales"?t("walletSrcSale"):src==="computerServices"?t("walletSrcComputer"):src==="printOrders"?t("walletSrcPrint"):src==="dueLedger"?t("walletSrcDue"):src==="schoolStudents"?t("walletSrcSchool"):src==="schoolDocuments"?t("walletSrcDocument"):t("walletSrcAgent");
}
function walletTypeLabel(type){
 const k=String(type||"").toLowerCase();
 if(k==="cash-in")return t("walletCashIn");
 if(k==="cash-out")return t("walletCashOut");
 if(k==="send-money")return t("walletSendMoney");
 if(k==="bill-pay")return t("walletBillPay");
 if(k==="float")return t("walletBalanceLoad");
 return t("walletPayment");
}
function getWalletOpening(m){return m==="nagad"?(Number(walletAccountingSettings.nagadOpening)||0):(Number(walletAccountingSettings.bkashOpening)||0)}
function getWalletCommRate(m){
 const r=m==="nagad"?Number(walletAccountingSettings.nagadCommRate):Number(walletAccountingSettings.bkashCommRate);
 return Number.isFinite(r)&&r>=0?r:4.1;
}
function walletDelta(type,amount){
 const a=Math.max(0,+amount||0);
 const k=String(type||"").toLowerCase();
 if(k==="cash-in"||k==="send-money"||k==="bill-pay")return -a;
 return a;
}
function buildMergedWalletTransactions(walletMethod){
 const m=walletMethod==="nagad"?"nagad":"bkash";
 const validTypes=["cash-in","cash-out","payment","send-money","bill-pay","float"];
 const directRaw=Array.isArray(m==="bkash"?moduleData.bkash:moduleData.nagad)?(m==="bkash"?moduleData.bkash:moduleData.nagad):[];
 const direct=directRaw.map(x=>({
  ...x,
  type:validTypes.includes(String(x.type||"").toLowerCase())?String(x.type).toLowerCase():"payment",
  amount:+x.amount||0,
  _createdMs:Date.parse(x.createdAt||0)||0,
  _source:x.sourceColl||"agent",
  _isDirect:true
 }));
 const consumedDirectIdx=new Set();
 const derivedCandidates=[];
 (salesData||[]).forEach(s=>{
  if(normalizePaymentMethod(s.paymentMethod||"cash")!==m)return;
  derivedCandidates.push({
   id:s.id||"",name:s.productName||"",phone:s.customerPhone||"",type:"payment",
   amount:+s.sellPrice||0,
   note:`${s.productName||""} x${s.quantity||1}${s.trxId?` · TrxID: ${s.trxId}`:""}`.trim(),
   createdAt:s.date||s.createdAt||"",_createdMs:Date.parse(s.date||s.createdAt||0)||0,
   _source:"sales",_sourceId:s.id||"",_isDirect:false
  });
 });
 (moduleData.computerServices||[]).forEach(c=>{
  if(normalizePaymentMethod(c.paymentMethod||"cash")!==m)return;
  derivedCandidates.push({
   id:c.id||"",name:c.name||"",phone:"",type:"payment",amount:+c.price||0,
   note:c.details||c.name||"",createdAt:c.createdAt||"",_createdMs:Date.parse(c.createdAt||0)||0,
   _source:"computerServices",_sourceId:c.id||"",_isDirect:false
  });
 });
 (moduleData.printOrders||[]).forEach(o=>{
  if(normalizePaymentMethod(o.paymentMethod||"cash")!==m)return;
  derivedCandidates.push({
   id:o.id||"",name:o.name||"",phone:o.phone||"",type:"payment",amount:+o.price||0,
   note:o.type||"Print",createdAt:o.createdAt||"",_createdMs:Date.parse(o.createdAt||0)||0,
   _source:"printOrders",_sourceId:o.id||"",_isDirect:false
  });
 });
 (moduleData.schoolStudents||[]).forEach(st=>{
  if(normalizePaymentMethod(st.paymentMethod||"cash")!==m||!(+st.fee>0))return;
  derivedCandidates.push({
   id:st.id||"",name:st.name||"",phone:st.phone||"",type:"payment",amount:+st.fee||0,
   note:`${st.schoolName||""}${st.className?` (${st.className})`:""}`.trim(),
   createdAt:st.createdAt||"",_createdMs:Date.parse(st.createdAt||0)||0,
   _source:"schoolStudents",_sourceId:st.id||"",_isDirect:false
  });
 });
 (moduleData.schoolDocuments||[]).forEach(docItem=>{
  if(normalizePaymentMethod(docItem.paymentMethod||"cash")!==m||!(+docItem.totalPrice>0))return;
  derivedCandidates.push({
   id:docItem.id||"",name:docItem.schoolName||"",phone:"",type:"payment",amount:+docItem.totalPrice||0,
   note:docItem.fileName||"",createdAt:docItem.createdAt||"",_createdMs:Date.parse(docItem.createdAt||0)||0,
   _source:"schoolDocuments",_sourceId:docItem.id||"",_isDirect:false
  });
 });
 (moduleData.due||[]).forEach(d=>{
  const isPay=d.entryType==="payment"||(!d.entryType&&d.status==="paid");
  if(!isPay||normalizePaymentMethod(d.paymentMethod||"cash")!==m)return;
  derivedCandidates.push({
   id:d.id||"",name:d.name||"",phone:d.phone||"",type:"payment",amount:+d.amount||0,
   note:d.note||t("walletSrcDue"),createdAt:d.paidAt||d.createdAt||"",_createdMs:Date.parse(d.paidAt||d.createdAt||0)||0,
   _source:"dueLedger",_sourceId:d.id||"",_isDirect:false
  });
 });
 const unlinkedDerived=[];
 derivedCandidates.forEach(cand=>{
  let matchIdx=-1;
  if(cand._sourceId){
   matchIdx=direct.findIndex((d,i)=>!consumedDirectIdx.has(i)&&d.sourceColl===cand._source&&d.sourceId===cand._sourceId);
  }
  if(matchIdx<0){
   matchIdx=direct.findIndex((d,i)=>{
    if(consumedDirectIdx.has(i)||d.type!=="payment")return false;
    if(Math.abs((+d.amount||0)-(+cand.amount||0))>0.01)return false;
    return Math.abs((d._createdMs||0)-(cand._createdMs||0))<=15000;
   });
  }
  if(matchIdx>=0){
   consumedDirectIdx.add(matchIdx);
   if(direct[matchIdx]._source==="agent")direct[matchIdx]._source=cand._source;
   if(!direct[matchIdx].name&&cand.name)direct[matchIdx].name=cand.name;
  }else{
   unlinkedDerived.push(cand);
  }
 });
 const chronological=[...direct,...unlinkedDerived].sort((a,b)=>(a._createdMs||0)-(b._createdMs||0)||String(a.createdAt||"").localeCompare(String(b.createdAt||"")));
 let running=getWalletOpening(m);
 chronological.forEach(item=>{
  const delta=walletDelta(item.type,item.amount);
  running=Math.round((running+delta)*100)/100;
  item._delta=delta;
  item._balanceAfter=running;
 });
 return chronological.reverse();
}
function calculateWalletAccounting(m,allTx){
 const opening=getWalletOpening(m),commRate=getWalletCommRate(m);
 const now=new Date(),ty=now.getFullYear(),tm=now.getMonth(),td=now.getDate();
 let totalIn=0,totalOut=0,cashInSum=0,cashOutSum=0,paymentSum=0,sendMoneySum=0,billPaySum=0,floatSum=0;
 let todayIn=0,todayOut=0,todayCommVol=0,monthIn=0,monthOut=0,monthCommVol=0;
 (allTx||[]).forEach(x=>{
  const amt=+x.amount||0,tp=x.type;
  const delta=x._delta!==undefined?x._delta:walletDelta(tp,amt);
  if(delta>=0)totalIn+=delta;else totalOut+=Math.abs(delta);
  if(tp==="cash-in")cashInSum+=amt;
  else if(tp==="cash-out")cashOutSum+=amt;
  else if(tp==="send-money")sendMoneySum+=amt;
  else if(tp==="bill-pay")billPaySum+=amt;
  else if(tp==="float")floatSum+=amt;
  else paymentSum+=amt;
  if(x._createdMs){
   const dt=new Date(x._createdMs),isMonth=dt.getFullYear()===ty&&dt.getMonth()===tm,isToday=isMonth&&dt.getDate()===td;
   const isComm=tp==="cash-in"||tp==="cash-out";
   if(isToday){
    if(delta>=0)todayIn+=delta;else todayOut+=Math.abs(delta);
    if(isComm)todayCommVol+=amt;
   }
   if(isMonth){
    if(delta>=0)monthIn+=delta;else monthOut+=Math.abs(delta);
    if(isComm)monthCommVol+=amt;
   }
  }
 });
 const r2=n=>Math.round(n*100)/100;
 return{
  opening:r2(opening),commRate,
  totalIn:r2(totalIn),totalOut:r2(totalOut),
  currentBalance:r2(opening+totalIn-totalOut),
  cashInSum:r2(cashInSum),cashOutSum:r2(cashOutSum),paymentSum:r2(paymentSum),sendMoneySum:r2(sendMoneySum),billPaySum:r2(billPaySum),floatSum:r2(floatSum),
  netCashChange:r2(cashInSum+billPaySum-cashOutSum-floatSum),
  totalCommission:r2(((cashInSum+cashOutSum)/1000)*commRate),
  todayIn:r2(todayIn),todayOut:r2(todayOut),todayCommission:r2((todayCommVol/1000)*commRate),
  monthIn:r2(monthIn),monthOut:r2(monthOut),monthCommission:r2((monthCommVol/1000)*commRate)
 };
}
function refreshWalletLedgers(){
 renderAgent("bkash-list",moduleData.bkash,"bkashTransactions");
 renderAgent("nagad-list",moduleData.nagad,"nagadTransactions");
 updateJarvisLiveBar();
}
function renderAgent(id,_unused,coll){
 const isNagad=coll==="nagadTransactions";
 const prefix=isNagad?"nagad":"bkash";
 const allTx=currentUser?buildMergedWalletTransactions(prefix):[];
 const acct=calculateWalletAccounting(prefix,allTx);
 const dashBalEl=$("dash-"+prefix+"-balance");
 if(dashBalEl){
  dashBalEl.textContent=currentUser?`${t("walletDashBalance")}: ৳${acct.currentBalance} · ${t("walletCommissionWord")}: ৳${acct.totalCommission}`:"";
 }
 const hisabEl=$(prefix+"-auto-hisab");
 if(hisabEl){
  const netCashTxt=(acct.netCashChange>=0?"+৳":"-৳")+Math.abs(acct.netCashChange);
  hisabEl.innerHTML=`
   <div class="agent-hisab-box is-balance"><span class="agent-hisab-label">${escapeHtml(t("walletCurrentBalance"))}</span><strong class="agent-hisab-value">৳${acct.currentBalance}</strong><span class="agent-hisab-sub">${escapeHtml(t("walletOpeningPrefix"))}: ৳${acct.opening}</span></div>
   <div class="agent-hisab-box"><span class="agent-hisab-label">${escapeHtml(t("walletMoneyIn"))}</span><strong class="agent-hisab-value delta-in">+৳${acct.totalIn}</strong><span class="agent-hisab-sub">খরচ: -৳${acct.totalOut}</span></div>
   <div class="agent-hisab-box"><span class="agent-hisab-label">${escapeHtml(t("walletNetCash"))}</span><strong class="agent-hisab-value">${netCashTxt}</strong><span class="agent-hisab-sub">In ৳${acct.cashInSum}${acct.billPaySum?` + Bill ৳${acct.billPaySum}`:""} − Out ৳${acct.cashOutSum}${acct.floatSum?` − Load ৳${acct.floatSum}`:""}</span></div>
   <div class="agent-hisab-box"><span class="agent-hisab-label">${language==="en"?"Shop sales via wallet (separate)":"দোকানের বিক্রি (আলাদা)"}</span><strong class="agent-hisab-value">৳${acct.paymentSum}</strong><span class="agent-hisab-sub">${language==="en"?"Not counted as agent cash-in/out commission volume":"এজেন্ট কমিশনের হিসাবে ধরা হয় না"}</span></div>
   <div class="agent-hisab-box"><span class="agent-hisab-label">${language==="en"?"Agent cash box":"এজেন্ট ক্যাশ বক্স"}</span><strong class="agent-hisab-value">${netCashTxt}</strong><span class="agent-hisab-sub">${language==="en"?"Cash-in + bill pay − cash-out − balance load":"ক্যাশ-ইন + বিল পে − ক্যাশ-আউট − ব্যালেন্স লোড"}</span></div>
   <div class="agent-hisab-box"><span class="agent-hisab-label">${escapeHtml(t("walletAutoCommission"))}</span><strong class="agent-hisab-value">৳${acct.totalCommission}</strong><span class="agent-hisab-sub">${escapeHtml(t("walletTodaySummary"))}: +৳${acct.todayIn} / -৳${acct.todayOut} · ${escapeHtml(t("walletCommissionWord"))} ৳${acct.todayCommission}</span></div>
  `;
 }
 const strip=$(prefix+"-summary-strip");
 if(strip){
  const sums={all:0,"cash-in":0,"cash-out":0,payment:0,"send-money":0,"bill-pay":0};
  const counts={all:0,"cash-in":0,"cash-out":0,payment:0,"send-money":0,"bill-pay":0};
  allTx.forEach(x=>{
   const amt=+x.amount||0,tp=counts[x.type]!==undefined?x.type:"payment";
   sums.all+=amt;counts.all+=1;
   sums[tp]+=amt;counts[tp]+=1;
  });
  const unit=t("walletCountUnit");
  strip.innerHTML=[
   {key:"all",label:t("walletTotalLabel"),cls:"is-total"},
   {key:"cash-in",label:t("walletCashIn"),cls:""},
   {key:"cash-out",label:t("walletCashOut"),cls:""},
   {key:"payment",label:t("walletPayment"),cls:""},
   {key:"send-money",label:t("walletSendMoney"),cls:""},
   {key:"bill-pay",label:t("walletBillPay"),cls:""}
  ].map(card=>`<div class="agent-kpi-card ${card.cls}"><span class="agent-kpi-label">${escapeHtml(card.label)}</span><strong class="agent-kpi-amount">৳${sums[card.key]}</strong><span class="agent-kpi-count">${counts[card.key]} ${escapeHtml(unit)}</span></div>`).join("");
 }
 const box=$(id);if(!box)return;
 const q=String($(prefix+"-search")?.value||"").trim().toLowerCase();
 const typeFilter=$(prefix+"-type-filter")?.value||"all";
 const periodFilter=$(prefix+"-period-filter")?.value||"all";
 const now=new Date(),todayY=now.getFullYear(),todayM=now.getMonth(),todayD=now.getDate();
 const filtered=allTx.filter(x=>{
  if(typeFilter!=="all"&&x.type!==typeFilter)return false;
  if(periodFilter!=="all"&&x._createdMs){
   const dt=new Date(x._createdMs);
   if(periodFilter==="today"&&(dt.getFullYear()!==todayY||dt.getMonth()!==todayM||dt.getDate()!==todayD))return false;
   if(periodFilter==="month"&&(dt.getFullYear()!==todayY||dt.getMonth()!==todayM))return false;
  }
  if(q){
   const hay=`${x.name||""} ${x.phone||""} ${x.note||""} ${x.type||""} ${walletSourceLabel(x._source)}`.toLowerCase();
   if(!hay.includes(q))return false;
  }
  return true;
 });
 const filteredAmt=filtered.reduce((n,x)=>n+(+x.amount||0),0);
 const metaEl=$(prefix+"-filtered-summary");
 if(metaEl){
  metaEl.textContent=allTx.length?t("walletShowingCount").replace("{count}",String(filtered.length)).replace("{amount}",String(Math.round(filteredAmt*100)/100)):"";
 }
 if(!filtered.length){
  box.innerHTML=`<table class="data-table"><thead><tr><th>${t("date")}</th><th>${t("walletSourceLabel")}</th><th>${t("name")}</th><th>${t("phone")}</th><th>${t("type")}</th><th>${t("walletFlowCol")}</th><th>${t("walletBalanceCol")}</th><th>${t("note")}</th><th>${t("action")}</th></tr></thead><tbody><tr><td colspan="9" class="center">${escapeHtml(t("noTransactions"))} · <span class="hint">${escapeHtml(t("emptyActionsHint"))}</span></td></tr></tbody></table>`;
  return;
 }
 box.innerHTML=`<table class="data-table"><thead><tr><th>${t("date")}</th><th>${t("walletSourceLabel")}</th><th>${t("name")}</th><th>${t("phone")}</th><th>${t("type")}</th><th>${t("walletFlowCol")}</th><th>${t("walletBalanceCol")}</th><th>${t("note")}</th><th>${t("action")}</th></tr></thead><tbody>${filtered.map(x=>{
  const actionCell=x._isDirect
   ?`<div class="due-row-actions"><button type="button" class="small-btn primary-soft record-edit-btn" data-edit-coll="${escapeHtml(coll)}" data-edit-id="${escapeHtml(x.id)}"><i class="fa-solid fa-pen"></i> ${escapeHtml(t("editRecordBtn"))}</button><button type="button" class="small-btn danger" data-coll="${escapeHtml(coll)}" data-id="${escapeHtml(x.id)}">${t("delete")}</button></div>`
   :`<span class="agent-source-badge">${escapeHtml(t("walletLinkedTag"))}</span>`;
  const flowCls=x._delta>=0?"delta-in":"delta-out";
  const flowTxt=(x._delta>=0?"+৳":"-৳")+Math.abs(x._delta||x.amount||0);
  return`<tr><td>${formatDate(x.createdAt)}</td><td><span class="agent-source-badge">${escapeHtml(walletSourceLabel(x._source))}</span></td><td>${escapeHtml(x.name||"")}</td><td>${escapeHtml(x.phone||"")}</td><td><span class="agent-tx-type-badge is-${escapeHtml(x.type)}">${escapeHtml(walletTypeLabel(x.type))}</span></td><td class="${flowCls}">${flowTxt}</td><td class="balance-cell">৳${x._balanceAfter??0}</td><td>${escapeHtml(x.note||"")}</td><td>${actionCell}</td></tr>`;
 }).join("")}</tbody></table>`;
}
function exportWalletCsv(prefix){
 if(!requireLogin())return;
 const allTx=buildMergedWalletTransactions(prefix);
 const header=["Date","Source","Name","Phone","Type","Delta","RunningBalance","Note"];
 const esc=v=>`"${String(v??"").replace(/"/g,'""')}"`;
 const rows=allTx.map(x=>[formatDate(x.createdAt),walletSourceLabel(x._source),x.name||"",x.phone||"",walletTypeLabel(x.type),x._delta,x._balanceAfter,x.note||""].map(esc).join(","));
 const csv="\uFEFF"+[header.join(","),...rows].join("\n");
 const blob=new Blob([csv],{type:"text/csv;charset=utf-8;"});
 const url=URL.createObjectURL(blob);
 const a=document.createElement("a");a.href=url;a.download=`${prefix}_all_transactions_${new Date().toISOString().slice(0,10)}.csv`;a.style.display="none";document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),4000);
}
function normalizeBdDigits(raw){
 const bn="০১২৩৪৫৬৭৮৯";
 return String(raw||"").replace(/[০-৯]/g,ch=>String(bn.indexOf(ch)));
}
function normalizeBdMobile(raw){
 let d=normalizeBdDigits(raw).replace(/[^\d]/g,"");
 if(d.startsWith("880")&&d.length>=13)d=d.slice(2);
 if(d.length===10&&d.startsWith("1"))d="0"+d;
 return /^01[3-9]\d{8}$/.test(d)?d:"";
}
function extractBdPhonesFromText(raw){
 const matches=normalizeBdDigits(raw).match(/(?:\+?88[-\s]?)?01[3-9](?:[-\s]?\d){8}/g)||[];
 const out=[];
 matches.forEach(m=>{
  const clean=normalizeBdMobile(m);
  if(clean&&!out.includes(clean))out.push(clean);
 });
 return out;
}
function lookupKnownCustomerName(phone){
 const target=normalizeBdMobile(phone);
 if(!target)return"";
 const pools=[
  ...(moduleData.bkash||[]),
  ...(moduleData.nagad||[]),
  ...(moduleData.due||[]),
  ...(moduleData.printOrders||[]),
  ...(moduleData.schoolStudents||[])
 ];
 for(const item of pools){
  if(normalizeBdMobile(item?.phone)===target){
   const nm=String(item?.name||"").trim();
   if(nm&&!/^01\d{9}$/.test(nm)&&!/^(bKash|Nagad)\s+(Auto|Webhook)/i.test(nm))return nm;
  }
 }
 return"";
}
function parseWalletShorthandLine(rawLine,defaultProvider="bkash"){
 const txt=normalizeBdDigits(String(rawLine||"").trim());
 if(!txt||txt.length<8)return null;
 const provider=/\bnagad\b|নগদ/i.test(txt)?"nagad":/\bbkash\b|বিকাশ/i.test(txt)?"bkash":(defaultProvider==="nagad"?"nagad":"bkash");
 const phones=extractBdPhonesFromText(txt);
 const cleaned=txt.replace(/(?:\+?88[-\s]?)?01[3-9](?:[-\s]?\d){8}/g," ").trim();
 const amtNums=(cleaned.match(/\b([0-9][0-9,]*(?:\.\d{1,2})?)\b/g)||[]).map(v=>Number(v.replace(/,/g,""))).filter(n=>Number.isFinite(n)&&n>0&&n<=10000000);
 if(!amtNums.length)return null;
 const amount=amtNums[0];
 let txType="";
 if(/\b(ci|cash[\s-]*in)\b|ক্যাশ\s*ইন/i.test(txt))txType="cash-in";
 else if(/\b(co|cash[\s-]*out)\b|ক্যাশ\s*আউট/i.test(txt))txType="cash-out";
 else if(/\b(sm|send[\s-]*money)\b|সেন্ড\s*মানি/i.test(txt))txType="send-money";
 else if(/\b(bp|bill[\s-]*pay|recharge)\b|বিল\s*পে|রিচার্জ/i.test(txt))txType="bill-pay";
 else if(/\b(fl|float|load)\b|লোড/i.test(txt))txType="float";
 else if(/\b(pay|payment|rc|rcv)\b|পেমেন্ট/i.test(txt))txType="payment";
 else if(phones.length)txType="cash-in";
 if(!txType)return null;
 const phone=phones[0]||"";
 const known=phone?lookupKnownCustomerName(phone):"";
 const boundOwn=normalizeBdMobile(provider==="nagad"?shopPaymentSettings.nagad:shopPaymentSettings.bkash);
 const noteParts=[];
 if(boundOwn)noteParts.push(`Agent: ${boundOwn}`);
 noteParts.push("Quick Auto");
 return{provider,type:txType,amount:Math.round(amount*100)/100,phone,name:known||phone||`${provider==="nagad"?"Nagad":"bKash"} Quick`,trxId:"",note:noteParts.join(" · ")};
}
function parseMfsSmsText(rawSms,defaultProvider="bkash"){
 const txt=normalizeBdDigits(String(rawSms||"").trim());
 if(!txt||txt.length<8)return null;
 const lower=txt.toLowerCase();
 let provider=defaultProvider==="nagad"?"nagad":"bkash";
 const hasNagadBrand=/\bnagad\b|নগদ|16167/i.test(txt);
 const hasBkashBrand=/\bbkash\b|বিকাশ|16247/i.test(txt);
 if(hasNagadBrand&&!hasBkashBrand)provider="nagad";
 else if(hasBkashBrand&&!hasNagadBrand)provider="bkash";
 // Both/neither brand mentioned: trust the box the SMS was pasted into.
 // "TrxID"/"TxnId" spelling alone must not reroute (Nagad SMS may say TrxID).
 let txType="";
 if(/bill\s*pay|pay\s*bill|bill\s*payment|utility\s*bill|বিল\s*পে|mobile\s*recharge|flexiload|মোবাইল\s*রিচার্জ/i.test(txt))txType="bill-pay";
 else if(/cash[\s-]*in|ক্যাশ\s*ইন/i.test(txt))txType="cash-in";
 else if(/cash[\s-]*out|ক্যাশ\s*আউট/i.test(txt))txType="cash-out";
 else if(/send\s*money|sent\s*(?:tk|bdt|৳)|সেন্ড\s*মানি/i.test(txt))txType="send-money";
 else if(/b2b|float|distributor|dealer|transfer\s+(?:of\s+)?(?:tk|bdt|৳)|balance\s+load|agent\s*load/i.test(txt))txType="float";
 else if(/payment|received\s*(?:tk|bdt|৳|payment|money)|money\s*received|পেমেন্ট|টাকা\s*পেয়েছেন/i.test(txt))txType="payment";
 if(!txType)return parseWalletShorthandLine(txt,defaultProvider);
 const cutIdx=lower.search(/\b(fee|comm|commission|balance|bal|চার্জ|কমিশন|ব্যালেন্স)\b/);
 const headSlice=cutIdx>4?txt.slice(0,cutIdx):txt;
 const amtA=/(?:tk\.?|bdt|৳|টাকা)\s*[:.]?\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i;
 const amtB=/([0-9][0-9,]*(?:\.\d{1,2})?)\s*(?:tk\.?|bdt|৳|টাকা)/i;
 const amtMatch=headSlice.match(amtA)||headSlice.match(amtB)||txt.match(amtA)||txt.match(amtB);
 const amount=amtMatch?Number(amtMatch[1].replace(/,/g,"")):0;
 if(!Number.isFinite(amount)||amount<=0)return parseWalletShorthandLine(txt,defaultProvider);
 const trxMatch=txt.match(/(?:trx\s*id|txn\s*id|transaction\s*id|ref)\s*[:#-]?\s*([A-Z0-9]{5,24})/i);
 const trxId=trxMatch?trxMatch[1].toUpperCase():"";
 const commMatch=txt.match(/(?:comm|commission|কমিশন)\s*[:.]?\s*(?:tk\.?|bdt|৳)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i);
 const commVal=commMatch?Number(commMatch[1].replace(/,/g,"")):0;
 const phoneMatches=extractBdPhonesFromText(txt);
 const boundOwn=normalizeBdMobile(provider==="nagad"?shopPaymentSettings.nagad:shopPaymentSettings.bkash);
 const customerPhone=phoneMatches.find(p=>p!==boundOwn)||phoneMatches[0]||"";
 const knownName=customerPhone?lookupKnownCustomerName(customerPhone):"";
 const acctMatch=txt.match(/(?:a\/c|account|biller|to)\s*[:#-]?\s*([A-Za-z0-9 ._-]{2,40})/i);
 const acctClean=acctMatch?acctMatch[1].replace(/\b(trx\s*id|txn\s*id|transaction\s*id|ref|fee|comm|commission|balance|bal)\b.*$/i,"").trim():"";
 const acctIsPhone=/^(?:\+?88)?01[3-9]\d{8}\b/.test(acctClean.replace(/[\s-]/g,""));
 const labelName=txType==="bill-pay"&&acctClean&&!acctIsPhone&&/[A-Za-z\u0980-\u09FF]/.test(acctClean)
  ?`Bill: ${acctClean}`
  :(knownName||customerPhone||`${provider==="nagad"?"Nagad":"bKash"} Auto`);
 const noteParts=[];
 if(boundOwn)noteParts.push(`Agent: ${boundOwn}`);
 if(trxId)noteParts.push(`TrxID: ${trxId}`);
 if(Number.isFinite(commVal)&&commVal>0)noteParts.push(`Comm: ৳${commVal}`);
 noteParts.push("SMS Auto");
 return{provider,type:txType,amount:Math.round(amount*100)/100,phone:customerPhone,name:labelName,trxId,note:noteParts.join(" · ")};
}
function parseMfsSmsBatch(rawText,defaultProvider="bkash"){
 const blocks=String(rawText||"")
  .split(/\n{2,}|(?<=\n)(?=(?:nagad\b|bkash\b|নগদ|বিকাশ|You have received|Cash[\s-]*In|Cash[\s-]*Out|Send Money|Bill Pay|Pay Bill|Payment of|Payment Tk|Money Received|Mobile Recharge|B2B|ক্যাশ\s*ইন|ক্যাশ\s*আউট|সেন্ড\s*মানি|বিল\s*পে))/i)
  .flatMap(blk=>{
   const trimmed=blk.trim();
   if(!trimmed)return[];
   const lines=trimmed.split(/\n+/).map(l=>l.trim()).filter(Boolean);
   if(lines.length>1&&lines.every(l=>l.length<64&&/^(?:ci|co|sm|bp|fl|pay|01\d)/i.test(l)))return lines;
   return[trimmed];
  })
  .filter(s=>s.length>=8);
 const seen=new Set(),items=[];
 blocks.forEach(blk=>{
  const parsed=parseMfsSmsText(blk,defaultProvider);
  if(!parsed)return;
  const sig=parsed.trxId?`${parsed.provider}:${parsed.trxId}`:`${parsed.provider}:${parsed.type}:${parsed.amount}:${parsed.phone}:${blk.slice(0,28)}`;
  if(seen.has(sig))return;
  seen.add(sig);
  items.push(parsed);
 });
 return items;
}
function walletExistingTrxSet(provider){
 const list=provider==="nagad"?(moduleData.nagad||[]):(moduleData.bkash||[]);
 const set=new Set();
 list.forEach(item=>{
  const sid=String(item.sourceId||"").trim();
  if(item.sourceColl==="smsPaste"&&/^[A-Z0-9]{5,24}$/i.test(sid))set.add(sid.toUpperCase());
  const m=String(item.note||"").match(/TrxID:\s*([A-Z0-9]{5,24})/i);
  if(m)set.add(m[1].toUpperCase());
 });
 return set;
}
async function walletApiHeaders(extra={}){
 const headers=workspaceHeaders(extra);
 if(currentUser&&typeof currentUser.getIdToken==="function"){
  try{headers.authorization="Bearer "+await currentUser.getIdToken()}catch{}
 }
 return headers;
}
function renderWalletVerificationState(){
 ["bkash","nagad"].forEach(prefix=>{
  const isNagad=prefix==="nagad";
  const num=isNagad?(shopPaymentSettings.nagad||""):(shopPaymentSettings.bkash||"");
  const verified=isNagad?Boolean(shopPaymentSettings.nagadVerified):Boolean(shopPaymentSettings.bkashVerified);
  const input=$(prefix+"-agent-number");
  if(input&&document.activeElement!==input)input.value=num;
  const badge=$(prefix+"-verify-badge");
  if(badge){
   badge.classList.remove("is-verified","is-saved","is-unset");
   if(!num){
    badge.classList.add("is-unset");
    badge.textContent=language==="en"?"Not set":"সেট নেই";
   }else if(verified){
    badge.classList.add("is-verified");
    badge.textContent=language==="en"?`Verified ✓ (${num})`:`ভেরিফাইড ✓ (${num})`;
   }else{
    badge.classList.add("is-saved");
    badge.textContent=language==="en"?`Saved (${num})`:`সংরক্ষিত (${num})`;
   }
  }
  const hookInput=$(prefix+"-webhook-url");
  if(hookInput){
   const fullUrl=currentUser?(walletVerifyState.webhookUrls[prefix]||""):"";
   hookInput.dataset.fullUrl=fullUrl;
   const revealed=hookInput.dataset.revealed==="1";
   hookInput.type=revealed?"text":"password";
   hookInput.value=fullUrl;
   const toggle=$(prefix+"-toggle-webhook-btn");
   if(toggle){toggle.textContent=revealed?(language==="en"?"Hide":"লুকান"):(language==="en"?"Show":"দেখাও");toggle.setAttribute("aria-pressed",revealed?"true":"false");}
  }
 });
}
async function saveWalletAgentNumber(prefix,{verified=false}={}){
 if(!requireLogin())return false;
 const isNagad=prefix==="nagad";
 const raw=$(prefix+"-agent-number")?.value||"";
 const normalized=normalizeBdMobile(raw);
 if(!normalized){
  showToast(language==="en"?"Enter a valid 11-digit mobile number (01XXXXXXXXX).":"সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (01XXXXXXXXX)।","warning");
  return false;
 }
 const prevNum=isNagad?shopPaymentSettings.nagad:shopPaymentSettings.bkash;
 const prevVerified=isNagad?shopPaymentSettings.nagadVerified:shopPaymentSettings.bkashVerified;
 const finalVerified=verified||(prevNum===normalized&&prevVerified);
 const nowIso=new Date().toISOString();
 const patch=isNagad
  ?{businessNagad:normalized,businessNagadVerified:finalVerified,...(finalVerified?{businessNagadVerifiedAt:nowIso}:{})}
  :{businessBkash:normalized,businessBkashVerified:finalVerified,...(finalVerified?{businessBkashVerifiedAt:nowIso}:{})};
 await saveBusinessSettings(patch);
 if(isNagad){
  shopPaymentSettings.nagad=normalized;
  shopPaymentSettings.nagadVerified=finalVerified;
  if(finalVerified)shopPaymentSettings.nagadVerifiedAt=nowIso;
  if($("business-nagad"))$("business-nagad").value=normalized;
 }else{
  shopPaymentSettings.bkash=normalized;
  shopPaymentSettings.bkashVerified=finalVerified;
  if(finalVerified)shopPaymentSettings.bkashVerifiedAt=nowIso;
  if($("business-bkash"))$("business-bkash").value=normalized;
 }
 updateSellModalWalletInfo();
 renderWalletVerificationState();
 try{
  const res=await fetch("/api/wallet/agent-link",{
   method:"POST",
   headers:await walletApiHeaders({"content-type":"application/json"}),
   body:JSON.stringify({provider:prefix,number:normalized,verified:finalVerified})
  });
  const data=await res.json().catch(()=>null);
  if(res.ok&&data?.webhookUrls){
   walletVerifyState.webhookUrls=data.webhookUrls;
   renderWalletVerificationState();
  }
 }catch{}
 const statusEl=$(prefix+"-verify-status");
 if(statusEl){
  statusEl.textContent=finalVerified
   ?(language==="en"?`Number ${normalized} verified ✓. Paste SMS or connect SMS Forwarder Webhook above to auto-add transactions.`:`${normalized} নম্বরটি ভেরিফাই হয়েছে ✓। এখন SMS পেস্ট বা Webhook দিয়ে সব লেনদেন অটো যোগ হবে।`)
   :(language==="en"?`Number ${normalized} saved. Click "Verify via OTP" or use SMS / Webhook auto-sync now.`:`${normalized} নম্বরটি সেভ হয়েছে। চাইলে OTP ভেরিফাই করুন অথবা এখনই SMS / Webhook দিয়ে অটো যোগ ব্যবহার করুন।`);
 }
 return true;
}
async function startWalletPhoneOtp(prefix){
 if(!requireLogin())return;
 if(walletVerifyState[prefix].sending)return;
 const normalized=normalizeBdMobile($(prefix+"-agent-number")?.value||"");
 const statusEl=$(prefix+"-verify-status");
 if(!normalized){
  if(statusEl)statusEl.textContent=language==="en"?"Enter a valid 11-digit number (01XXXXXXXXX) first.":"আগে সঠিক ১১ ডিজিটের নম্বর দিন (01XXXXXXXXX)।";
  return;
 }
 if(!auth||!auth.currentUser||isWorkspaceMode()||!fbPhoneAuthProvider||!fbRecaptchaVerifier){
  if(statusEl)statusEl.textContent=language==="en"
   ?"SMS OTP is not available right now. You can still click Save Number and use SMS / Webhook auto-sync."
   :"SMS OTP এখন পাওয়া যাচ্ছে না। তবে 'নম্বর সেভ' করে SMS / Webhook অটো-সিঙ্ক এখনই ব্যবহার করতে পারবেন।";
  return;
 }
 const btn=$(prefix+"-send-otp-btn");
 walletVerifyState[prefix].sending=true;
 if(btn)btn.disabled=true;
 if(statusEl)statusEl.textContent=language==="en"?"Sending SMS OTP...":"SMS OTP পাঠানো হচ্ছে...";
 try{
  const staleRecaptcha=walletVerifyState[prefix].recaptcha;
  walletVerifyState[prefix].recaptcha=null;
  if(staleRecaptcha){
   setTimeout(()=>{try{staleRecaptcha.clear()}catch{}},2500);
  }
  const hostBox=$(prefix+"-recaptcha-box");
  if(!hostBox)throw new Error("reCAPTCHA container missing");
  Array.from(hostBox.children).forEach((el,idx)=>{
   el.hidden=true;
   if(idx<hostBox.children.length-3){try{el.remove()}catch{}}
  });
  const mountEl=document.createElement("div");
  hostBox.appendChild(mountEl);
  const verifier=new fbRecaptchaVerifier(auth,mountEl,{size:"invisible"});
  walletVerifyState[prefix].recaptcha=verifier;
  const e164="+88"+normalized;
  const phoneProvider=new fbPhoneAuthProvider(auth);
  const verificationId=await phoneProvider.verifyPhoneNumber(e164,verifier);
  walletVerifyState[prefix].verificationId=verificationId;
  walletVerifyState[prefix].pendingPhone=normalized;
  if($(prefix+"-otp-row"))$(prefix+"-otp-row").hidden=false;
  if($(prefix+"-otp-code"))$(prefix+"-otp-code").focus();
  if(statusEl)statusEl.textContent=language==="en"?`OTP sent to ${e164}. Enter the 6-digit code below.`:`${e164} নম্বরে OTP পাঠানো হয়েছে। নিচে কোড লিখে যাচাই করুন।`;
 }catch(err){
  const failedRecaptcha=walletVerifyState[prefix].recaptcha;
  walletVerifyState[prefix].recaptcha=null;
  if(failedRecaptcha){
   setTimeout(()=>{try{failedRecaptcha.clear()}catch{}},2500);
  }
  const hostBox=$(prefix+"-recaptcha-box");
  if(hostBox){
   Array.from(hostBox.children).forEach(el=>{el.hidden=true;});
  }
  const code=err?.code||"";
  let msg=err?.message||"OTP failed";
  if(code==="auth/operation-not-allowed"||/CONFIGURATION_NOT_FOUND/i.test(msg)){
   msg=language==="en"
    ?"SMS OTP is not available right now. Click Save Number to use SMS/Webhook auto-sync."
    :"SMS OTP এখন পাওয়া যাচ্ছে না। 'নম্বর সেভ' চেপে SMS / Webhook অটো-সিঙ্ক ব্যবহার করুন।";
  }else if(code==="auth/billing-not-enabled"||/BILLING_NOT_ENABLED/i.test(msg)){
   msg=language==="en"
    ?"Live SMS OTP is not available right now. Click Save Number to use SMS/Webhook auto-sync."
    :"লাইভ SMS OTP এখন পাওয়া যাচ্ছে না। 'নম্বর সেভ' চেপে SMS / Webhook অটো-সিঙ্ক ব্যবহার করুন।";
  }else if(code==="auth/unauthorized-domain"||code==="auth/app-not-authorized"){
   msg=language==="en"
    ?"SMS OTP could not be sent from here. Click Save Number to use SMS/Webhook auto-sync."
    :"এখান থেকে SMS OTP পাঠানো যায়নি। 'নম্বর সেভ' চেপে SMS / Webhook অটো-সিঙ্ক ব্যবহার করুন।";
  }else if(code==="auth/too-many-requests"||code==="auth/quota-exceeded"){
   msg=language==="en"
    ?"SMS limit reached or blocked temporarily. Try again later, or click Save Number."
    :"SMS লিমিট পূর্ণ হয়েছে বা সাময়িকভাবে ব্লক করা হয়েছে। কিছুক্ষণ পর চেষ্টা করুন, অথবা 'নম্বর সেভ' চাপুন।";
  }else if(code==="auth/invalid-phone-number"){
   msg=language==="en"
    ?"Invalid phone number format. Use 11 digits starting with 01 (e.g., 017XXXXXXXX)."
    :"নম্বরটি সঠিক নয়। 01 দিয়ে শুরু হওয়া ১১ ডিজিটের নম্বর দিন (যেমন: 017XXXXXXXX)।";
  }else if(code==="auth/captcha-check-failed"||code==="auth/missing-client-identifier"){
   msg=language==="en"
    ?"reCAPTCHA verification failed. Disable ad-blockers/extensions on this site or refresh (Ctrl+Shift+R) and try again."
    :"reCAPTCHA যাচাই ব্যর্থ হয়েছে। ব্রাউজার এক্সটেনশন/অ্যাড-ব্লকার বন্ধ করে Ctrl+Shift+R দিয়ে রিলোড করে আবার চেষ্টা করুন।";
  }else if(/SMS_REGION|region|blocked/i.test(msg)){
   msg=language==="en"
    ?"SMS could not be sent to this number right now. Click Save Number to use SMS/Webhook auto-sync."
    :"এই নম্বরে এখন SMS পাঠানো যায়নি। 'নম্বর সেভ' চেপে SMS / Webhook অটো-সিঙ্ক ব্যবহার করুন।";
  }
  if(statusEl)statusEl.textContent=msg;
 }finally{
  walletVerifyState[prefix].sending=false;
  if(btn)btn.disabled=false;
 }
}
async function confirmWalletPhoneOtp(prefix){
 const statusEl=$(prefix+"-verify-status");
 const code=String($(prefix+"-otp-code")?.value||"").trim();
 const verificationId=walletVerifyState[prefix].verificationId;
 if(!verificationId||code.length<4){
  if(statusEl)statusEl.textContent=language==="en"?"Enter the OTP code first.":"আগে OTP কোডটি লিখুন।";
  return;
 }
 const btn=$(prefix+"-confirm-otp-btn");
 if(btn)btn.disabled=true;
 try{
  const cred=fbPhoneAuthProvider.credential(verificationId,code);
  if(fbUpdatePhoneNumber&&auth?.currentUser){
   await fbUpdatePhoneNumber(auth.currentUser,cred);
  }
  if($(prefix+"-agent-number")&&walletVerifyState[prefix].pendingPhone){
   $(prefix+"-agent-number").value=walletVerifyState[prefix].pendingPhone;
  }
  await saveWalletAgentNumber(prefix,{verified:true});
  walletVerifyState[prefix].verificationId="";
  if($(prefix+"-otp-row"))$(prefix+"-otp-row").hidden=true;
  if($(prefix+"-otp-code"))$(prefix+"-otp-code").value="";
  showToast(language==="en"?"Agent number OTP verified!":"এজেন্ট নম্বর সফলভাবে ভেরিফাই হয়েছে!","success");
 }catch(err){
  const codeErr=err?.code||"";
  let errText=err?.message||"OTP verification failed";
  if(codeErr==="auth/requires-recent-login"){
   errText=language==="en"?"Please sign out and sign in with Google again, then verify OTP.":"নিরাপত্তার জন্য একবার লগআউট করে আবার Google দিয়ে লগইন করে OTP দিন।";
  }else if(codeErr==="auth/invalid-verification-code"){
   errText=language==="en"?"Incorrect 6-digit OTP code. Check and try again.":"OTP কোডটি ভুল হয়েছে। সঠিক ৬ ডিজিটের কোড দিন।";
  }else if(codeErr==="auth/code-expired"){
   errText=language==="en"?"OTP code expired. Click Verify via OTP to request a new code.":"OTP কোডের মেয়াদ শেষ হয়েছে। আবার 'OTP ভেরিফাই করুন' চাপুন।";
  }
  if(statusEl)statusEl.textContent=errText;
 }finally{
  if(btn)btn.disabled=false;
 }
}
async function syncWalletWebhookLink({forceSync=false}={}){
 if(!currentUser)return;
 try{
  const headers=await walletApiHeaders();
  const res=await fetch("/api/wallet/agent-link",{headers});
  const ct=res.headers.get("content-type")||"";
  if(!res.ok||!ct.includes("application/json"))return;
  const data=await res.json();
  if(data?.webhookUrls){
   walletVerifyState.webhookUrls=data.webhookUrls;
   renderWalletVerificationState();
  }
  const pCount=Number(data?.pendingCount)||0;
  ["bkash","nagad"].forEach(p=>{
   const el=$(p+"-pending-badge");
   if(el){
    el.hidden=pCount<=0;
    el.textContent=pCount>0?(language==="en"?`${pCount} pending`:`${pCount}টি পেন্ডিং`):"";
   }
  });
  if((pCount>0||forceSync)&&!walletVerifyState.syncBusy){
   await syncWalletWebhookPending({manual:forceSync});
  }
 }catch{}
}
async function syncWalletWebhookPending({manual=false}={}){
 if(!currentUser||walletVerifyState.syncBusy)return;
 walletVerifyState.syncBusy=true;
 try{
  const headers=await walletApiHeaders();
  const res=await fetch("/api/wallet/pending",{headers});
  const ct=res.headers.get("content-type")||"";
  if(!res.ok||!ct.includes("application/json"))return;
  const data=await res.json();
  const items=Array.isArray(data?.items)?data.items:[];
  const ackIds=[];
  let added=0;
  for(const item of items){
   const prov=item.provider==="nagad"?"nagad":"bkash";
   const coll=prov==="nagad"?"nagadTransactions":"bkashTransactions";
   const seen=walletExistingTrxSet(prov);
   const trxKey=String(item.trxId||"").toUpperCase();
   if(trxKey&&seen.has(trxKey)){
    ackIds.push(item.id);
    continue;
   }
   try{
    const phoneClean=cleanPhone(String(item.phone||"")).slice(0,32);
    const known=phoneClean?lookupKnownCustomerName(phoneClean):"";
    const finalName=(known||String(item.name||"")).slice(0,200);
    await addDoc(collection(db,coll),{
     uid:currentUser.uid,
     name:finalName,
     phone:phoneClean,
     type:["cash-in","cash-out","payment","send-money","bill-pay","float"].includes(item.type)?item.type:"payment",
     amount:Math.max(0,+item.amount||0),
     note:String(item.note||"Webhook Auto").slice(0,400),
     sourceColl:"smsWebhook",
     sourceId:String(item.id||"").slice(0,128),
     createdAt:item.createdAt||new Date().toISOString()
    });
    ackIds.push(item.id);
    added++;
   }catch{}
  }
  if(ackIds.length){
   await fetch("/api/wallet/ack",{
    method:"POST",
    headers:await walletApiHeaders({"content-type":"application/json"}),
    body:JSON.stringify({ids:ackIds})
   }).catch(()=>{});
  }
  const remCount=Math.max(0,items.length-ackIds.length);
  const nowStr=new Date().toLocaleTimeString(language==="en"?"en-US":"bn-BD",{hour:"2-digit",minute:"2-digit",second:"2-digit"});
  ["bkash","nagad"].forEach(p=>{
   const el=$(p+"-pending-badge");
   if(el){
    el.hidden=remCount<=0;
    el.textContent=remCount>0?(language==="en"?`${remCount} pending`:`${remCount}টি পেন্ডিং`):"";
   }
   const liveEl=$(p+"-webhook-live-info");
   if(liveEl&&currentUser){
    liveEl.textContent=language==="en"
     ?`Auto-sync active · Last checked: ${nowStr}`
     :`অটো-সিঙ্ক চালু · শেষ চেক: ${nowStr}`;
   }
  });
  if(added>0){
   showToast(language==="en"?`Auto-synced ${added} SMS transaction(s).`:`অটো-সিঙ্ক থেকে ${added}টি লেনদেন যোগ হয়েছে!`,"success");
  }else if(manual){
   showToast(language==="en"?"No new Webhook SMS transactions pending.":"নতুন কোনো Webhook SMS জমা নেই।","info");
  }
 }finally{
  walletVerifyState.syncBusy=false;
 }
}
function renderSmsLivePreview(prefix){
 const previewEl=$(prefix+"-sms-preview");
 if(!previewEl)return;
 const raw=$(prefix+"-sms-paste")?.value||"";
 if(!raw.trim()){previewEl.hidden=true;previewEl.textContent="";previewEl.classList.remove("is-error");return}
 const parsed=parseMfsSmsBatch(raw,prefix);
 previewEl.hidden=false;
 if(!parsed.length){
  previewEl.classList.add("is-error");
  previewEl.textContent=language==="en"
   ?"Waiting for valid SMS or shorthand (e.g., ci 017XXXXXXXX 1000)"
   :"সঠিক SMS অথবা শর্টকাট দিন (যেমন: ci 017XXXXXXXX 1000)";
  return;
 }
 previewEl.classList.remove("is-error");
 previewEl.textContent=parsed.map(it=>{
  const provName=it.provider==="nagad"?(language==="en"?"Nagad":"নগদ"):(language==="en"?"bKash":"বিকাশ");
  return`${provName} · ${walletTypeLabel(it.type)} · ৳${it.amount}${it.phone?` · ${it.phone}`:""}${it.trxId?` · ${it.trxId}`:""}`;
 }).join("  |  ");
}
function updateWalletFormPreview(prefix){
 const previewEl=$(prefix+"-form-live-preview");
 if(!previewEl)return;
 const amt=Number($(prefix+"-amount")?.value)||0;
 const txType=$(prefix+"-type")?.value||"cash-in";
 if(!(amt>0)){previewEl.hidden=true;previewEl.textContent="";return}
 const allTx=currentUser?buildMergedWalletTransactions(prefix):[];
 const acct=calculateWalletAccounting(prefix,allTx);
 const delta=walletDelta(txType,amt);
 const nextBal=Math.round((acct.currentBalance+delta)*100)/100;
 const isComm=txType==="cash-in"||txType==="cash-out";
 const estComm=isComm?Math.round(((amt/1000)*acct.commRate)*100)/100:0;
 previewEl.hidden=false;
 previewEl.textContent=language==="en"
  ?`Auto Preview: ${delta>=0?"+৳":"-৳"}${Math.abs(delta)} · New Balance: ৳${nextBal}${estComm?` · Auto Commission: +৳${estComm}`:""}`
  :`অটো হিসাব: ${delta>=0?"+৳":"-৳"}${Math.abs(delta)} · নতুন ব্যালেন্স হবে: ৳${nextBal}${estComm?` · অটো কমিশন: +৳${estComm}`:""}`;
}
async function importPastedWalletSms(prefix,{silentEmpty=false}={}){
 if(!requireLogin())return;
 const raw=$(prefix+"-sms-paste")?.value||"";
 const parsed=parseMfsSmsBatch(raw,prefix);
 const statusEl=$(prefix+"-verify-status");
 if(!parsed.length){
  const invalidErr=language==="en"
   ?"Could not detect valid bKash/Nagad SMS transaction text. Check that Tk amount and type (Cash In, Cash Out, Payment, Send Money, Bill Pay) are included — nothing was added."
   :"সঠিক বিকাশ/নগদ SMS পাওয়া যায়নি। SMS-এ টাকার পরিমাণ ও ধরন (Cash In, Cash Out, Payment, Send Money, Bill Pay) আছে কিনা দেখুন — কোনো এন্ট্রি যোগ হয়নি।";
  if(!silentEmpty){
   if(statusEl){statusEl.style.color="#dc2626";statusEl.textContent=invalidErr;}
   showToast(invalidErr,"error",4500);
  }
  return;
 }
 const seenBkash=walletExistingTrxSet("bkash"),seenNagad=walletExistingTrxSet("nagad");
 let added=0,skipped=0,routedBkash=0,routedNagad=0;
 for(const item of parsed){
  const seen=item.provider==="nagad"?seenNagad:seenBkash;
  if(item.trxId&&seen.has(item.trxId)){skipped++;continue;}
  const coll=item.provider==="nagad"?"nagadTransactions":"bkashTransactions";
  const ok=await saveCollection(coll,{name:item.name,phone:item.phone,type:item.type,amount:item.amount,note:item.note,sourceColl:"smsPaste",sourceId:item.trxId||""});
  if(ok){
   added++;
   if(item.provider==="nagad")routedNagad++;else routedBkash++;
   if(item.trxId)seen.add(item.trxId);
  }
 }
 if(added>0&&$(prefix+"-sms-paste")){
  $(prefix+"-sms-paste").value="";
  renderSmsLivePreview(prefix);
 }
 const routeNote=routedBkash&&routedNagad
  ?(language==="en"?` (bKash: ${routedBkash}, Nagad: ${routedNagad})`:` (বিকাশ: ${routedBkash}, নগদ: ${routedNagad})`)
  :routedNagad&&prefix==="bkash"?(language==="en"?" (auto-routed to Nagad)":" (অটো নগদ এজেন্টে যোগ হয়েছে)")
  :routedBkash&&prefix==="nagad"?(language==="en"?" (auto-routed to bKash)":" (অটো বিকাশ এজেন্টে যোগ হয়েছে)"):"";
 const msg=language==="en"
  ?`Auto-added ${added} transaction(s)${routeNote}${skipped?`, skipped ${skipped} duplicate TrxID`:""}.`
  :`${added}টি লেনদেন অটো যোগ হয়েছে${routeNote}${skipped?` (${skipped}টি ডুপ্লিকেট TrxID বাদ দেওয়া হয়েছে)`:""}।`;
 if(statusEl){statusEl.style.color=added>0?"#15803d":"#b45309";statusEl.textContent=msg;}
 if(added>0)showToast(msg,"success",3800);
 else if(skipped>0)showToast(msg,"warning",3800);
}
let walletPollTick=0;
setInterval(()=>{
 if(!currentUser||document.visibilityState==="hidden")return;
 walletPollTick++;
 const onWalletPage=activePageId==="bkash"||activePageId==="nagad";
 if(onWalletPage||walletPollTick%3===0)syncWalletWebhookPending({manual:false});
},5000);
window.addEventListener("focus",()=>{if(currentUser)syncWalletWebhookPending({manual:false})});
document.addEventListener("visibilitychange",()=>{if(currentUser&&document.visibilityState==="visible")syncWalletWebhookPending({manual:false})});
const walletAutoPastePref=localStorage.getItem("sera-wallet-autopaste")!=="false";
["bkash","nagad"].forEach(prefix=>{
 const autoToggle=$(prefix+"-auto-paste-toggle");
 if(autoToggle){
  autoToggle.checked=walletAutoPastePref;
  autoToggle.addEventListener("change",e=>{
   const on=Boolean(e.target.checked);
   localStorage.setItem("sera-wallet-autopaste",on?"true":"false");
   ["bkash-auto-paste-toggle","nagad-auto-paste-toggle"].forEach(id=>{if($(id))$(id).checked=on});
  });
 }
 const pasteBox=$(prefix+"-sms-paste");
 if(pasteBox){
  let pasteAutoTimer=null;
  pasteBox.addEventListener("input",()=>renderSmsLivePreview(prefix));
  pasteBox.addEventListener("paste",()=>{
   setTimeout(()=>{
    renderSmsLivePreview(prefix);
    const on=$(prefix+"-auto-paste-toggle")?.checked;
    if(on&&currentUser){
     if(pasteAutoTimer)clearTimeout(pasteAutoTimer);
     pasteAutoTimer=setTimeout(()=>importPastedWalletSms(prefix,{silentEmpty:true}),220);
    }
   },40);
  });
 }
 $(prefix+"-clip-btn")?.addEventListener("click",async()=>{
  if(!requireLogin())return;
  if(!navigator.clipboard?.readText){
   showToast(language==="en"?"Paste SMS in the box above; clipboard read is blocked by browser.":"ব্রাউজার ক্লিপবোর্ড ব্লক করেছে—উপরের বক্সে সরাসরি পেস্ট করুন।","warning");
   return;
  }
  try{
   const clipTxt=(await navigator.clipboard.readText()||"").trim();
   if(!clipTxt){
    showToast(language==="en"?"Clipboard is empty. Copy a bKash/Nagad SMS first.":"ক্লিপবোর্ড খালি। আগে বিকাশ/নগদ SMS কপি করুন।","warning");
    return;
   }
   if($(prefix+"-sms-paste"))$(prefix+"-sms-paste").value=clipTxt;
   renderSmsLivePreview(prefix);
   await importPastedWalletSms(prefix);
  }catch{
   showToast(language==="en"?"Allow clipboard permission or paste SMS directly into the box.":"ক্লিপবোর্ড পারমিশন দিন অথবা বক্সে সরাসরি পেস্ট করুন।","warning");
  }
 });
 $(prefix+"-search")?.addEventListener("input",refreshWalletLedgers);
 $(prefix+"-type-filter")?.addEventListener("change",refreshWalletLedgers);
 $(prefix+"-period-filter")?.addEventListener("change",refreshWalletLedgers);
 $(prefix+"-export-csv")?.addEventListener("click",()=>exportWalletCsv(prefix));
 $(prefix+"-save-number-btn")?.addEventListener("click",()=>saveWalletAgentNumber(prefix,{verified:false}).catch(err=>showToast(t("saveError")+err.message,"error")));
 $(prefix+"-send-otp-btn")?.addEventListener("click",()=>startWalletPhoneOtp(prefix));
 $(prefix+"-confirm-otp-btn")?.addEventListener("click",()=>confirmWalletPhoneOtp(prefix));
 $(prefix+"-parse-sms-btn")?.addEventListener("click",()=>importPastedWalletSms(prefix));
 $(prefix+"-copy-webhook-btn")?.addEventListener("click",async()=>{
  const url=$(prefix+"-webhook-url")?.dataset.fullUrl||$(prefix+"-webhook-url")?.value||"";
  if(!url){showToast(t("loginRequired"),"warning");return}
  try{await navigator.clipboard.writeText(url);showToast(language==="en"?"Webhook URL copied!":"Webhook লিংক কপি হয়েছে!","success")}
  catch{$(prefix+"-webhook-url")?.select();document.execCommand("copy");showToast("Copied!","success")}
 });
 $(prefix+"-sync-webhook-btn")?.addEventListener("click",()=>{if(requireLogin())syncWalletWebhookLink({forceSync:true})});
 $(prefix+"-toggle-webhook-btn")?.addEventListener("click",()=>{const input=$(prefix+"-webhook-url");if(!input)return;input.dataset.revealed=input.dataset.revealed==="1"?"0":"1";renderWalletVerificationState();});
 $(prefix+"-hisab-form")?.addEventListener("submit",async e=>{
  e.preventDefault();
  if(!requireLogin())return;
  const openVal=Number($(prefix+"-opening-input")?.value)||0;
  const commVal=Math.max(0,Number($(prefix+"-comm-rate-input")?.value));
  const rate=Number.isFinite(commVal)?commVal:4.1;
  const patch=prefix==="nagad"
   ?{nagadOpeningBalance:openVal,nagadCommissionRate:rate}
   :{bkashOpeningBalance:openVal,bkashCommissionRate:rate};
  try{
   await saveBusinessSettings(patch);
   if(prefix==="nagad"){walletAccountingSettings.nagadOpening=openVal;walletAccountingSettings.nagadCommRate=rate}
   else{walletAccountingSettings.bkashOpening=openVal;walletAccountingSettings.bkashCommRate=rate}
   refreshWalletLedgers();
   showToast(t("walletHisabSaved"),"success",2500);
  }catch(err){showToast(t("saveError")+err.message,"error")}
 });
 $("dash-"+prefix+"-card")?.addEventListener("click",()=>showPage(prefix));
 $("dash-"+prefix+"-card")?.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" ")showPage(prefix)});
});
let dueActiveTab="accounts";
let activeDueStatementKey="";
let activeDuePayMaxBal=0;
let activeDueReceiptCtx=null;
function toLocalDateTimeValue(isoOrDate){
 const dt=isoOrDate?new Date(isoOrDate):new Date();
 if(Number.isNaN(dt.getTime()))return"";
 const pad=n=>String(n).padStart(2,"0");
 return `${dt.getFullYear()}-${pad(dt.getMonth()+1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}
function getDueLedgerSummary(){
 const eng=window.SeraDueLedger;
 const list=Array.isArray(moduleData.due)?moduleData.due:[];
 if(eng?.computeSummary)return eng.computeSummary(list);
 let totalOutstanding=0,totalDue=0,totalPaid=0;
 list.forEach(x=>{
  const amt=+x.amount||0;
  if(x.entryType==="payment"){totalPaid+=amt}
  else if(x.status==="paid"&&!x.entryType){totalDue+=amt;totalPaid+=amt}
  else{totalDue+=amt}
 });
 totalOutstanding=Math.max(0,Math.round((totalDue-totalPaid)*100)/100);
 return {totalOutstanding,totalDue,totalPaid,totalCustomers:0,dueCustomers:0,paidCustomers:0,entryCount:list.length,dueEntryCount:0,paymentCount:0,accounts:[]};
}
function getDueLedgerTotalOutstanding(){
 return getDueLedgerSummary().totalOutstanding;
}
function findDueAccountByKeyOrName(key,name="",phone=""){
 const sum=getDueLedgerSummary();
 if(key){
  const byKey=sum.accounts.find(a=>a.key===key);
  if(byKey)return byKey;
 }
 const eng=window.SeraDueLedger;
 const normKey=eng?.customerKeyFor?eng.customerKeyFor({name,phone}):"";
 if(normKey){
  const byNorm=sum.accounts.find(a=>a.key===normKey);
  if(byNorm)return byNorm;
 }
 const nm=String(name||"").trim().toLowerCase();
 if(nm){
  return sum.accounts.find(a=>String(a.name||"").trim().toLowerCase()===nm)||null;
 }
 return null;
}
function getDueShopMeta(){
 return {
  shopName:$("business-name")?.value.trim()||(language==="en"?"Sera Business Hub":"সেরা বিজনেস হাব"),
  shopPhone:$("business-phone")?.value.trim()||"",
  shopAddress:$("business-address")?.value.trim()||""
 };
}
function populateDueCustomerDatalist(accounts){
 const dl=$("due-customer-datalist");
 if(!dl)return;
 dl.innerHTML=(accounts||[]).map(a=>`<option value="${escapeHtml(a.name)}">${escapeHtml(a.phone?`${a.phone} · ৳${a.balance}`:`৳${a.balance}`)}</option>`).join("");
}
function getCurrentDueFilters(){
 return {
  search:$("due-search")?.value||"",
  status:$("due-status-filter")?.value||"all",
  period:$("due-period-filter")?.value||"all"
 };
}
function renderDueSummaryStrip(sum){
 const strip=$("due-summary-strip");
 if(!strip)return;
 strip.innerHTML=`
  <div class="due-kpi-card is-balance">
   <span class="due-kpi-ic"><i class="fa-solid fa-wallet"></i></span>
   <div class="due-kpi-copy"><span>${escapeHtml(t("dueTotalOutstanding"))}</span><strong>৳${sum.totalOutstanding.toLocaleString("en-US")}</strong><small>${sum.dueCustomers} ${escapeHtml(t("dueCustomersCount"))}</small></div>
  </div>
  <div class="due-kpi-card is-credit">
   <span class="due-kpi-ic"><i class="fa-solid fa-arrow-trend-up"></i></span>
   <div class="due-kpi-copy"><span>${escapeHtml(t("dueTotalCredit"))}</span><strong>৳${sum.totalDue.toLocaleString("en-US")}</strong><small>${sum.dueEntryCount} ${language==="en"?"credit entries":"টি বাকি এন্ট্রি"}</small></div>
  </div>
  <div class="due-kpi-card is-paid">
   <span class="due-kpi-ic"><i class="fa-solid fa-circle-check"></i></span>
   <div class="due-kpi-copy"><span>${escapeHtml(t("dueTotalCollected"))}</span><strong>৳${sum.totalPaid.toLocaleString("en-US")}</strong><small>${sum.paymentCount} ${language==="en"?"payments":"টি জমা এন্ট্রি"}</small></div>
  </div>
  <div class="due-kpi-card is-cust">
   <span class="due-kpi-ic"><i class="fa-solid fa-users"></i></span>
   <div class="due-kpi-copy"><span>${escapeHtml(t("dueAllCustomers"))}</span><strong>${sum.totalCustomers}</strong><small>${sum.paidCustomers} ${escapeHtml(t("dueFilterPaid"))}</small></div>
  </div>`;
}
function renderDue(a){
 const box=$("due-list");if(!box)return;
 const eng=window.SeraDueLedger;
 const list=Array.isArray(a)?a:(Array.isArray(moduleData.due)?moduleData.due:[]);
 const sum=getDueLedgerSummary();
 renderDueSummaryStrip(sum);
 populateDueCustomerDatalist(sum.accounts);
 const filters=getCurrentDueFilters();
 const filteredAccounts=eng?.filterAccounts?eng.filterAccounts(sum.accounts,filters):sum.accounts;
 const allEnriched=sum.accounts.flatMap(acc=>acc.entries||[]).sort((x,y)=>(y._ts||0)-(x._ts||0));
 const filteredTx=eng?.filterRecords?eng.filterRecords(allEnriched,filters):allEnriched;
 const metaEl=$("due-filtered-summary");
 if(metaEl){
  metaEl.textContent=dueActiveTab==="accounts"
   ?(language==="en"?`Showing ${filteredAccounts.length} customer account(s) · Remaining Due: ৳${filteredAccounts.reduce((s,c)=>s+c.balance,0)}`:`মোট ${filteredAccounts.length}টি কাস্টমার হিসাব · অবশিষ্ট বাকি: ৳${filteredAccounts.reduce((s,c)=>s+c.balance,0)}`)
   :(language==="en"?`Showing ${filteredTx.length} transaction(s)`:`মোট ${filteredTx.length}টি লেনদেন দেখানো হচ্ছে`);
 }
 if(!list.length){
  box.innerHTML=`<p class="center">${escapeHtml(t("noDues"))}</p>`;
  if(activeDueStatementKey&&$("due-statement-modal")?.style.display==="flex")closeDueStatementModal();
  return;
 }
 const shopMeta=getDueShopMeta();
 if(dueActiveTab==="accounts"){
  if(!filteredAccounts.length){box.innerHTML=`<p class="center">${escapeHtml(t("dueNoMatch"))}</p>`;return}
  box.innerHTML=`<table class="data-table"><thead><tr><th>${escapeHtml(t("customerName"))}</th><th>${escapeHtml(t("dueTotalCredit"))}</th><th>${escapeHtml(t("dueTotalCollected"))}</th><th>${escapeHtml(t("dueCurrentBalance"))}</th><th>${escapeHtml(t("status"))}</th><th>${escapeHtml(t("dueEntryDates"))}</th><th>${escapeHtml(t("action"))}</th></tr></thead><tbody>${filteredAccounts.map(acc=>{
   const isSettled=acc.balance<=0;
   const msg=eng?.buildReminderMessage?eng.buildReminderMessage({customerName:acc.name,balance:acc.balance,totalDue:acc.totalDue,totalPaid:acc.totalPaid,shopName:shopMeta.shopName,shopPhone:shopMeta.shopPhone,lang:language}):"";
   const waHref=acc.phone&&eng?.buildWhatsAppHref?eng.buildWhatsAppHref(acc.phone,msg):"";
   const smsHref=acc.phone&&eng?.buildSmsHref?eng.buildSmsHref(acc.phone,msg):"";
   const remindBtns=acc.phone
    ?`${waHref?`<a class="small-btn wa-soft" href="${escapeHtml(waHref)}" target="_blank" rel="noopener noreferrer" title="WhatsApp"><i class="fa-brands fa-whatsapp"></i></a>`:""}${smsHref?`<a class="small-btn sms-soft" href="${escapeHtml(smsHref)}" title="SMS"><i class="fa-solid fa-comment-sms"></i></a>`:""}`
    :"";
   return`<tr>
    <td><button type="button" class="due-cust-link" data-key="${escapeHtml(acc.key)}">${escapeHtml(acc.name)}</button><span class="due-cust-sub">${escapeHtml(acc.phone||"—")} · ${acc.entryCount} ${language==="en"?"entries":"টি এন্ট্রি"}</span></td>
    <td>৳${acc.totalDue}</td>
    <td class="due-amt-paid">৳${acc.totalPaid}</td>
    <td class="${isSettled?"due-bal-zero":"due-amt-due"}">৳${acc.balance}</td>
    <td><span class="due-status-pill ${isSettled?"is-paid":"is-due"}">${escapeHtml(isSettled?t("dueZeroSettled"):t("dueStatus"))}</span></td>
    <td><div class="due-entry-dates">${(acc.chronologicalEntries||[]).map(e=>`<span class="entry-date"><i class="fa-regular fa-calendar-days"></i> ${escapeHtml(formatDate(e.paidAt||e.createdAt||""))} · ${escapeHtml(e._kind==="payment"||e._kind==="legacy_paid"?(language==="en"?"Paid":"জমা"):(language==="en"?"Due":"বাকি"))} ৳${escapeHtml(e.amount||0)}</span>`).join("")||"—"}</div></td>
    <td><div class="due-row-actions">
     ${isSettled?"":`<button type="button" class="small-btn success due-receive-btn" data-key="${escapeHtml(acc.key)}"><i class="fa-solid fa-hand-holding-dollar"></i> ${escapeHtml(language==="en"?"Pay":"জমা")}</button>`}
     <button type="button" class="small-btn primary-soft due-stmt-btn" data-key="${escapeHtml(acc.key)}"><i class="fa-solid fa-book-open"></i> ${escapeHtml(t("dueStatementBtn"))}</button>
     <button type="button" class="small-btn due-customer-pdf-btn" data-key="${escapeHtml(acc.key)}" title="${escapeHtml(t("dueCustomerPdf"))}"><i class="fa-solid fa-file-pdf"></i> PDF</button>
     <button type="button" class="small-btn due-receipt-btn" data-key="${escapeHtml(acc.key)}" title="${escapeHtml(t("dueReceiptBtn"))}"><i class="fa-solid fa-receipt"></i></button>
     ${remindBtns}
    </div></td>
   </tr>`;
  }).join("")}</tbody></table>`;
 }else{
  if(!filteredTx.length){box.innerHTML=`<p class="center">${escapeHtml(t("dueNoMatch"))}</p>`;return}
  box.innerHTML=`<table class="data-table"><thead><tr><th>${escapeHtml(t("dueDateTimeLabel"))}</th><th>${escapeHtml(t("dueReceiptNo"))}</th><th>${escapeHtml(t("customerName"))}</th><th>${escapeHtml(t("type"))}</th><th>${escapeHtml(t("amount"))}</th><th>${escapeHtml(t("paymentMethod"))}</th><th>${escapeHtml(t("note"))}</th><th>${escapeHtml(t("action"))}</th></tr></thead><tbody>${filteredTx.map(x=>{
   const cls=eng?.classifyEntry?eng.classifyEntry(x):{kind:x.entryType==="payment"?"payment":"due"};
   const isPay=cls.kind==="payment"||cls.kind==="legacy_paid";
   const typeLabel=cls.kind==="payment"?t("dueEntryTypePayment"):cls.kind==="legacy_paid"?t("paid"):t("dueEntryTypeDue");
   const amtClass=isPay?"due-amt-paid":"due-amt-due";
   const prefix=cls.kind==="payment"?"-":(cls.kind==="due"?"+":"");
   const payCell=renderPaymentBadgeHtml(isPay?(x.paymentMethod||"cash"):"due");
   const tsLabel=formatDate(x.paidAt||x.createdAt||"");
   return`<tr>
    <td><span class="entry-date"><i class="fa-regular fa-calendar-days"></i> ${escapeHtml(tsLabel)}</span></td>
    <td><code>${escapeHtml(x.receiptNo||"—")}</code></td>
    <td><button type="button" class="due-cust-link" data-key="${escapeHtml(x._customerKey||"")}">${escapeHtml(x.name||"")}</button><span class="due-cust-sub">${escapeHtml(x.phone||"")}</span></td>
    <td><span class="due-status-pill ${isPay?"is-paid":"is-due"}">${escapeHtml(typeLabel)}</span></td>
    <td class="${amtClass}">${prefix}৳${escapeHtml(x.amount||0)}</td>
    <td>${payCell}</td>
    <td>${escapeHtml(x.note||"")}</td>
    <td><div class="due-row-actions">
     <button type="button" class="small-btn due-receipt-btn" data-id="${escapeHtml(x.id||"")}" title="${escapeHtml(t("dueReceiptBtn"))}"><i class="fa-solid fa-receipt"></i></button>
     <button type="button" class="small-btn primary-soft due-edit-btn" data-id="${escapeHtml(x.id||"")}" title="${escapeHtml(t("dueEditBtn"))}"><i class="fa-solid fa-pen"></i></button>
     <button type="button" class="small-btn danger" data-coll="dueLedger" data-id="${escapeHtml(x.id||"")}">${escapeHtml(t("delete"))}</button>
    </div></td>
   </tr>`;
  }).join("")}</tbody></table>`;
 }
 if(activeDueStatementKey&&$("due-statement-modal")?.style.display==="flex"){
  renderDueStatementModalContent(activeDueStatementKey);
 }
}
function updateDuePayPreview(){
 const bal=activeDuePayMaxBal;
 const box=$("due-pay-after-preview");
 if(!box)return;
 const amt=Math.max(0,Number($("due-pay-amount")?.value)||0);
 if(bal<=0||!amt){box.hidden=true;return}
 const rem=Math.max(0,Math.round((bal-amt)*100)/100);
 const over=Math.max(0,Math.round((amt-bal)*100)/100);
 box.classList.toggle("is-warning",over>0);
 box.textContent=over>0?(language==="en"?`⚠ ৳${over} extra — it will stay as advance/credit.`:`⚠ বাড়তি ৳${over} — অগ্রিম/জমা হিসেবে থাকবে।`):`${t("dueAfterPayPreview")} ৳${rem}${rem===0?` (${t("paid")})`:""}`;
 box.hidden=false;
}
function openDuePayModal(accKey=""){
 if(!requireLogin())return;
 const acc=accKey?findDueAccountByKeyOrName(accKey):null;
 const form=$("due-pay-form");
 if(form)form.reset();
 if($("due-pay-name"))$("due-pay-name").value=acc?.name||"";
 if($("due-pay-phone"))$("due-pay-phone").value=acc?.phone||"";
 if($("due-pay-date"))$("due-pay-date").value=toLocalDateTimeValue(new Date());
 activeDuePayMaxBal=acc?.balance||0;
 const balBox=$("due-pay-balance-box");
 if(balBox){
  balBox.hidden=!acc;
  if($("due-pay-current-bal"))$("due-pay-current-bal").textContent=`৳${activeDuePayMaxBal}`;
 }
 if(acc&&acc.balance>0&&$("due-pay-amount"))$("due-pay-amount").value=String(acc.balance);
 updateDuePayPreview();
 const m=$("due-pay-modal");if(m)m.style.display="flex";
}
function closeDuePayModal(){const m=$("due-pay-modal");if(m)m.style.display="none"}
function renderDueStatementModalContent(accKey){
 const acc=findDueAccountByKeyOrName(accKey);
 if(!acc){closeDueStatementModal();return}
 const eng=window.SeraDueLedger;
 const shopMeta=getDueShopMeta();
 $("due-statement-title").textContent=acc.name;
 $("due-statement-phone").textContent=`${acc.phone||"—"} · ${acc.entryCount} ${language==="en"?"transactions":"টি লেনদেন"}`;
 const isZero=acc.balance<=0;
 $("due-statement-summary").innerHTML=`
  <div class="due-stmt-kpi"><span>${escapeHtml(t("dueTotalCredit"))}</span><strong>৳${acc.totalDue}</strong></div>
  <div class="due-stmt-kpi"><span>${escapeHtml(t("dueTotalCollected"))}</span><strong class="due-amt-paid">৳${acc.totalPaid}</strong></div>
  <div class="due-stmt-kpi is-bal ${isZero?"is-zero":""}"><span>${escapeHtml(t("dueCurrentBalance"))}</span><strong>৳${acc.balance}</strong></div>`;
 const msg=eng?.buildReminderMessage?eng.buildReminderMessage({customerName:acc.name,balance:acc.balance,totalDue:acc.totalDue,totalPaid:acc.totalPaid,shopName:shopMeta.shopName,shopPhone:shopMeta.shopPhone,lang:language}):"";
 const waHref=acc.phone&&eng?.buildWhatsAppHref?eng.buildWhatsAppHref(acc.phone,msg):"";
 const smsHref=acc.phone&&eng?.buildSmsHref?eng.buildSmsHref(acc.phone,msg):"";
 $("due-statement-actions").innerHTML=`
  ${isZero?"":`<button type="button" class="small-btn success due-receive-btn" data-key="${escapeHtml(acc.key)}"><i class="fa-solid fa-hand-holding-dollar"></i> ${escapeHtml(t("dueReceivePayment"))}</button>`}
  <button type="button" class="small-btn primary-soft due-receipt-btn" data-key="${escapeHtml(acc.key)}"><i class="fa-solid fa-receipt"></i> ${escapeHtml(t("dueReceiptBtn"))}</button>
  <button type="button" class="small-btn primary-soft" id="due-stmt-pdf-btn" data-key="${escapeHtml(acc.key)}"><i class="fa-solid fa-file-pdf"></i> ${escapeHtml(t("dueCustomerPdf"))}</button>
  ${waHref?`<a class="small-btn wa-soft" href="${escapeHtml(waHref)}" target="_blank" rel="noopener noreferrer"><i class="fa-brands fa-whatsapp"></i> WhatsApp</a>`:""}
  ${smsHref?`<a class="small-btn sms-soft" href="${escapeHtml(smsHref)}"><i class="fa-solid fa-comment-sms"></i> SMS</a>`:""}
  <button type="button" class="small-btn due-copy-remind-btn" data-key="${escapeHtml(acc.key)}"><i class="fa-regular fa-copy"></i> ${escapeHtml(t("dueCopyReminder"))}</button>`;
 $("due-statement-list").innerHTML=`<table class="data-table"><thead><tr><th>${escapeHtml(t("dueDateTimeLabel"))}</th><th>${escapeHtml(t("type"))}</th><th>${escapeHtml(t("dueTotalCredit"))}</th><th>${escapeHtml(t("dueTotalCollected"))}</th><th>${escapeHtml(t("dueRunningBal"))}</th><th>${escapeHtml(t("paymentMethod"))}</th><th>${escapeHtml(t("note"))}</th><th>${escapeHtml(t("action"))}</th></tr></thead><tbody>${acc.chronologicalEntries.map(e=>{
  const isPay=e._kind==="payment"||e._kind==="legacy_paid";
  const lbl=e._kind==="payment"?t("dueEntryTypePayment"):e._kind==="legacy_paid"?t("paid"):t("dueEntryTypeDue");
  return`<tr>
   <td><span class="entry-date"><i class="fa-regular fa-calendar-days"></i> ${escapeHtml(formatDate(e.paidAt||e.createdAt||""))}</span></td>
   <td><span class="due-status-pill ${isPay?"is-paid":"is-due"}">${escapeHtml(lbl)}</span></td>
   <td class="due-amt-due">${e._creditAmount>0?"৳"+e._creditAmount:"—"}</td>
   <td class="due-amt-paid">${e._paidAmount>0?"৳"+e._paidAmount:"—"}</td>
   <td><strong>${(e._advanceAmount>0)?(language==="en"?`Advance ৳${e._advanceAmount}`:`অগ্রিম ৳${e._advanceAmount}`):`৳${e._runningBalance??0}`}</strong></td>
   <td>${renderPaymentBadgeHtml(isPay?(e.paymentMethod||"cash"):"due")}</td>
   <td>${escapeHtml(e.note||"")}</td>
   <td><div class="due-row-actions">
    <button type="button" class="small-btn due-receipt-btn" data-id="${escapeHtml(e.id||"")}"><i class="fa-solid fa-receipt"></i></button>
    <button type="button" class="small-btn primary-soft due-edit-btn" data-id="${escapeHtml(e.id||"")}"><i class="fa-solid fa-pen"></i></button>
    <button type="button" class="small-btn danger" data-coll="dueLedger" data-id="${escapeHtml(e.id||"")}">${escapeHtml(t("delete"))}</button>
   </div></td>
  </tr>`;
 }).join("")}</tbody></table>`;
}
function openDueStatementModal(accKey){
 activeDueStatementKey=accKey;
 renderDueStatementModalContent(accKey);
 const m=$("due-statement-modal");if(m)m.style.display="flex";
}
function closeDueStatementModal(){activeDueStatementKey="";const m=$("due-statement-modal");if(m)m.style.display="none"}
function openDueEditModal(docId){
 if(!requireLogin())return;
 const item=(moduleData.due||[]).find(x=>x.id===docId);
 if(!item)return;
 const cls=window.SeraDueLedger?.classifyEntry?window.SeraDueLedger.classifyEntry(item):{kind:item.entryType==="payment"?"payment":"due"};
 const isPay=cls.kind==="payment"||cls.kind==="legacy_paid";
 $("due-edit-id").value=item.id;
 $("due-edit-type").value=isPay?"payment":"due";
 $("due-edit-name").value=item.name||"";
 $("due-edit-phone").value=item.phone||"";
 $("due-edit-amount").value=String(item.amount??0);
 $("due-edit-method").value=isPay?normalizePaymentMethod(item.paymentMethod||"cash"):"due";
 $("due-edit-date").value=toLocalDateTimeValue(item.paidAt||item.createdAt||new Date());
 $("due-edit-note").value=item.note||"";
 const m=$("due-edit-modal");if(m)m.style.display="flex";
}
function closeDueEditModal(){const m=$("due-edit-modal");if(m)m.style.display="none"}
function openDueReceiptModal({entryId="",accountKey=""}={}){
 const eng=window.SeraDueLedger;
 const shopMeta=getDueShopMeta();
 let item=null,acc=null;
 if(entryId){
  item=(moduleData.due||[]).find(x=>x.id===entryId)||null;
  if(item)acc=findDueAccountByKeyOrName("",item.name,item.phone);
 }else if(accountKey){
  acc=findDueAccountByKeyOrName(accountKey);
 }
 if(!item&&!acc)return;
 const custName=item?.name||acc?.name||"";
 const custPhone=item?.phone||acc?.phone||"";
 const balance=acc?.balance??0;
 const totalDue=acc?.totalDue??0;
 const totalPaid=acc?.totalPaid??0;
 const cls=item&&eng?.classifyEntry?eng.classifyEntry(item):null;
 const isPayEntry=cls&&(cls.kind==="payment"||cls.kind==="legacy_paid");
 const receiptNo=item?.receiptNo||(eng?.generateReceiptNo?eng.generateReceiptNo(isPayEntry?"payment":"due"):`DUE-${Date.now()}`);
 const tsText=formatDate(item?(item.paidAt||item.createdAt):(acc?.lastIso||new Date().toISOString()));
 const msg=eng?.buildReminderMessage?eng.buildReminderMessage({customerName:custName,balance,totalDue,totalPaid,shopName:shopMeta.shopName,shopPhone:shopMeta.shopPhone,lang:language}):"";
 const waHref=custPhone&&eng?.buildWhatsAppHref?eng.buildWhatsAppHref(custPhone,msg):"";
 const smsHref=custPhone&&eng?.buildSmsHref?eng.buildSmsHref(custPhone,msg):"";
 activeDueReceiptCtx={receiptNo,custName,custPhone,balance,totalDue,totalPaid,item,acc,msg,shopMeta};
 $("due-receipt-paper").innerHTML=`
  <h4>${escapeHtml(shopMeta.shopName)}</h4>
  <div class="due-receipt-head-meta">${escapeHtml(shopMeta.shopAddress||"")}${shopMeta.shopPhone?` · ${escapeHtml(shopMeta.shopPhone)}`:""}<br><strong>${escapeHtml(item?(isPayEntry?(language==="en"?"Payment Receipt":"টাকা জমার রসিদ"):(language==="en"?"Credit Sale Receipt":"বাকি বিক্রয় রসিদ")):(language==="en"?"Customer Account Statement":"কাস্টমার বাকি রসিদ"))}</strong></div>
  <div class="due-receipt-row"><span>${escapeHtml(t("dueReceiptNo"))}</span><strong>${escapeHtml(receiptNo)}</strong></div>
  <div class="due-receipt-row"><span>${escapeHtml(t("dueDateTimeLabel"))}</span><strong>${escapeHtml(tsText)}</strong></div>
  <div class="due-receipt-row"><span>${escapeHtml(t("customerName"))}</span><strong>${escapeHtml(custName)}</strong></div>
  <div class="due-receipt-row"><span>${escapeHtml(t("mobile"))}</span><strong>${escapeHtml(custPhone||"—")}</strong></div>
  ${item?`<div class="due-receipt-row"><span>${escapeHtml(isPayEntry?(language==="en"?"Amount Received":"জমার পরিমাণ"):(language==="en"?"Credit Amount":"বাকির পরিমাণ"))}</span><strong>৳${escapeHtml(item.amount||0)}</strong></div>
  <div class="due-receipt-row"><span>${escapeHtml(t("paymentMethod"))}</span><strong>${escapeHtml(paymentMethodLabel(item.paymentMethod||(isPayEntry?"cash":"due")))}</strong></div>
  ${item.note?`<div class="due-receipt-row"><span>${escapeHtml(t("note"))}</span><strong>${escapeHtml(item.note)}</strong></div>`:""}`:""}
  <div class="due-receipt-row"><span>${escapeHtml(t("dueTotalCredit"))}</span><strong>৳${totalDue}</strong></div>
  <div class="due-receipt-row"><span>${escapeHtml(t("dueTotalCollected"))}</span><strong>৳${totalPaid}</strong></div>
  <div class="due-receipt-total"><span>${escapeHtml(t("dueCurrentBalance"))}</span><span>৳${balance} ${balance===0?`(${escapeHtml(t("paid"))})`:""}</span></div>
  <div class="due-receipt-foot">${escapeHtml(language==="en"?"Thank you for your business!":"ধন্যবাদ, আবার আসবেন!")}</div>`;
 $("due-receipt-actions").innerHTML=`
  <button type="button" class="small-btn primary-soft" id="due-receipt-print-btn"><i class="fa-solid fa-print"></i> ${escapeHtml(t("duePrintReceipt"))}</button>
  <button type="button" class="small-btn primary-soft" id="due-receipt-pdf-btn"><i class="fa-solid fa-file-pdf"></i> ${escapeHtml(t("dueDownloadPdf"))}</button>
  ${waHref?`<a class="small-btn wa-soft" href="${escapeHtml(waHref)}" target="_blank" rel="noopener noreferrer"><i class="fa-brands fa-whatsapp"></i> WhatsApp</a>`:""}
  ${smsHref?`<a class="small-btn sms-soft" href="${escapeHtml(smsHref)}"><i class="fa-solid fa-comment-sms"></i> SMS</a>`:""}
  <button type="button" class="small-btn" id="due-receipt-copy-btn"><i class="fa-regular fa-copy"></i> ${escapeHtml(t("dueCopyReminder"))}</button>`;
 const m=$("due-receipt-modal");if(m)m.style.display="flex";
}
function closeDueReceiptModal(){const m=$("due-receipt-modal");if(m)m.style.display="none"}
async function copyDueReminderText(msg){
 if(!msg)return;
 try{await navigator.clipboard.writeText(msg);showToast(t("dueReminderCopied"),"success",2500)}
 catch{showToast(msg,"info",3600)}
}
function downloadBlobFile(content,mime,filename){
 const blob=new Blob([content],{type:mime});
 const url=URL.createObjectURL(blob);
 const a=document.createElement("a");a.href=url;a.download=filename;a.style.display="none";document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),4000);
}
function exportDueCsv(){
 const eng=window.SeraDueLedger;if(!eng)return;
 const sum=getDueLedgerSummary();
 const csv=eng.buildCsv(sum.accounts,sum.accounts.flatMap(a=>a.chronologicalEntries||[]),language);
 downloadBlobFile(csv,"text/csv;charset=utf-8;",`due_ledger_${new Date().toISOString().slice(0,10)}.csv`);
}
function exportDueExcel(){
 const eng=window.SeraDueLedger;if(!eng)return;
 const sum=getDueLedgerSummary();
 const shop=getDueShopMeta();
 const xls=eng.buildExcelHtml(sum.accounts,sum.accounts.flatMap(a=>a.chronologicalEntries||[]),{shopName:shop.shopName,lang:language,generatedAt:formatDate(new Date().toISOString())});
 downloadBlobFile(xls,"application/vnd.ms-excel;charset=utf-8;",`due_ledger_${new Date().toISOString().slice(0,10)}.xls`);
}

// PDF libraries load from CDN; if blocked/offline, retry alternate CDNs, then
// fall back to a built-in canvas->PDF writer so reports always download.
function loadScriptOnce(src){return new Promise((res,rej)=>{const el=document.createElement("script");el.src=src;el.async=true;const to=setTimeout(()=>{el.remove();rej(new Error("timeout"))},8000);el.onload=()=>{clearTimeout(to);res()};el.onerror=()=>{clearTimeout(to);el.remove();rej(new Error("load"))};document.head.appendChild(el)})}
async function ensurePdfLibs(){
 if(window.jspdf?.jsPDF&&window.html2canvas)return true;
 const urls=[["https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js","https://unpkg.com/jspdf@2.5.1/dist/jspdf.umd.min.js"],["https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js","https://unpkg.com/html2canvas@1.4.1/dist/html2canvas.min.js"]];
 for(const group of urls){for(const u of group){try{await loadScriptOnce(u);break}catch{}}}
 return !!(window.jspdf?.jsPDF);
}
function canvasPagesToPdfBlob(canvases,pageWmm=210,pageHmm=297){
 const enc=new TextEncoder();const chunks=[];let len=0;const offsets=[];
 const push=x=>{const b=typeof x==="string"?enc.encode(x):x;chunks.push(b);len+=b.length};
 const obj=(n,body)=>{offsets[n]=len;push(`${n} 0 obj\n`);if(typeof body==="function")body();else push(body);push("\nendobj\n")};
 push("%PDF-1.4\n");
 const pageIds=canvases.map((_,i)=>4+i*3);
 obj(1,"<< /Type /Catalog /Pages 2 0 R >>");
 obj(2,`<< /Type /Pages /Kids [${pageIds.map(id=>id+" 0 R").join(" ")}] /Count ${canvases.length} >>`);
 obj(3,"<< /Producer (Sera Business Hub) >>");
 canvases.forEach((canvas,i)=>{
  const pageId=pageIds[i],imgId=pageId+1,contentId=pageId+2;
  const dataUrl=canvas.toDataURL("image/jpeg",0.98);
  const bin=atob(dataUrl.split(",")[1]);const img=new Uint8Array(bin.length);
  for(let j=0;j<bin.length;j++)img[j]=bin.charCodeAt(j);
  const wPt=(pageWmm*72/25.4).toFixed(2),hPt=(pageHmm*72/25.4).toFixed(2);
  const imgH=Math.min(+hPt,(canvas.height*+wPt)/canvas.width).toFixed(2);
  obj(pageId,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /XObject << /Im${i} ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`);
  obj(imgId,()=>{push(`<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>\nstream\n`);push(img);push("\nendstream")});
  const content=`q ${wPt} 0 0 ${imgH} 0 ${(hPt-imgH).toFixed(2)} cm /Im${i} Do Q`;
  obj(contentId,`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
 });
 const xref=len;const total=4+canvases.length*3;
 push(`xref\n0 ${total}\n0000000000 65535 f \n`);
 for(let n=1;n<total;n++)push(String(offsets[n]).padStart(10,"0")+" 00000 n \n");
 push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF`);
 return new Blob(chunks,{type:"application/pdf"});
}
function addCanvasFitToPage(pdf,canvas,pageWmm,pageHmm){
 // Fit whole canvas inside page preserving aspect ratio (never crop right edge)
 let imgW=pageWmm,imgH=(canvas.height*imgW)/canvas.width;
 if(imgH>pageHmm){imgH=pageHmm;imgW=(canvas.width*imgH)/canvas.height}
 pdf.addImage(canvas.toDataURL("image/png"),"PNG",(pageWmm-imgW)/2,0,imgW,imgH,undefined,"FAST");
}
function addCanvasPaged(pdf,canvas,pageWmm,pageHmm){
 // Slice a tall report canvas into full-width pages at readable size
 // instead of shrinking the whole table onto one page.
 const pageAspect=pageHmm/pageWmm;
 const sliceH=Math.max(1,Math.floor(canvas.width*pageAspect));
 let y=0,first=true;
 while(y<canvas.height){
  const h=Math.min(sliceH,canvas.height-y);
  const page=document.createElement("canvas");page.width=canvas.width;page.height=h;
  const pctx=page.getContext("2d");pctx.fillStyle="#fff";pctx.fillRect(0,0,page.width,page.height);
  pctx.drawImage(canvas,0,y,canvas.width,h,0,0,canvas.width,h);
  if(!first)pdf.addPage();
  const imgH=pageHmm*(h/sliceH);
  pdf.addImage(page.toDataURL("image/png"),"PNG",0,0,pageWmm,imgH,undefined,"FAST");
  first=false;y+=h;
 }
}
function drawTableReportCanvases({shopName,title,headers,rows,summaryLines=[],colWidths=null}){
 const font=" 'Noto Sans Bengali','Hind Siliguri',Arial,sans-serif";
 const widths=colWidths&&colWidths.length===headers.length?colWidths.map(w=>706*w/100):headers.map(()=>706/headers.length);
 const colX=widths.map((w,i)=>44+widths.slice(0,i).reduce((a,b)=>a+b,0));
 const rowHeight=row=>Math.max(34,Math.max(...row.map(c=>String(c).split("\n").length))*22+12);
 // Paginate: never silently drop rows beyond the first page.
 const pages=[];let current=[],used=0;
 const firstCap=1123-240,otherCap=1123-190;
 rows.forEach(row=>{
  const h=rowHeight(row),cap=pages.length===0&&current.length===0?firstCap:(pages.length===0?firstCap:otherCap);
  if(current.length&&used+h>cap){pages.push(current);current=[];used=0}
  current.push(row);used+=h;
 });
 pages.push(current);
 return pages.map((pageRows,pi)=>{
  const canvas=document.createElement("canvas");canvas.width=1588;canvas.height=2246;const ctx=canvas.getContext("2d");ctx.scale(2,2);
  ctx.fillStyle="#fff";ctx.fillRect(0,0,794,1123);
  ctx.fillStyle="#000";ctx.font="800 26px"+font;ctx.fillText(shopName||"সেরা বিজনেস হাব",44,54);
  ctx.fillStyle="#111";ctx.font="700 16px"+font;ctx.fillText(title+(pages.length>1?` (${pi+1}/${pages.length})`:""),44,80);
  ctx.fillStyle="#1d4ed8";ctx.fillRect(44,92,706,3);
  let y=120;ctx.font="800 16px"+font;ctx.fillStyle="#000";
  if(pi===0){summaryLines.forEach(line=>{ctx.fillText(line,44,y);y+=26});y+=8}
  ctx.fillStyle="#0b3d91";ctx.fillRect(44,y,706,38);ctx.fillStyle="#fff";ctx.font="800 14px"+font;
  headers.forEach((h,i)=>ctx.fillText(String(h),colX[i]+6,y+25,widths[i]-12));y+=38;
  ctx.font="700 14px"+font;
  pageRows.forEach((row,r)=>{const lines=row.map(c=>String(c).split("\n"));const rowH=rowHeight(row);ctx.fillStyle=r%2?"#e8eef7":"#fff";ctx.fillRect(44,y,706,rowH);ctx.strokeStyle="#64748b";ctx.lineWidth=1.2;ctx.strokeRect(44,y,706,rowH);ctx.fillStyle="#000";lines.forEach((cell,i)=>cell.forEach((line,li)=>ctx.fillText(line,colX[i]+6,y+23+li*22,widths[i]-12)));y+=rowH});
  if(!rows.length){ctx.fillStyle="#000";ctx.font="800 16px"+font;ctx.fillText(t("noDues"),50,y+24)}
  return canvas;
 });
}
function drawTableReportCanvas(opts){return drawTableReportCanvases(opts)[0]}
async function exportDuePdf(singleAccKey=""){
 await ensurePdfLibs();
 const {jsPDF}=window.jspdf||{};
 const shop=getDueShopMeta();
 const sum=getDueLedgerSummary();
 const acc=singleAccKey?findDueAccountByKeyOrName(singleAccKey):null;
 const title=acc?`${t("due")} — ${acc.name}`:(language==="en"?"Due Ledger Report":"বাকি খাতা রিপোর্ট");
 const rows=acc
  ?acc.chronologicalEntries.map((e,i)=>[formatPdfNumber(i+1),e.receiptNo||"—",formatPdfDate(e.paidAt||e.createdAt||""),e._kind==="payment"?t("dueEntryTypePayment"):t("dueEntryTypeDue"),formatPdfMoney(e._creditAmount||0),formatPdfMoney(e._paidAmount||0),formatPdfMoney(e._runningBalance||0)])
  :sum.accounts.map((a,i)=>[formatPdfNumber(i+1),a.name,a.phone||"—",(a.chronologicalEntries||[]).map(e=>`${formatPdfDate(e.paidAt||e.createdAt||"")} · ${e._kind==="payment"||e._kind==="legacy_paid"?(language==="en"?"Paid":"জমা"):(language==="en"?"Due":"বাকি")} ${formatPdfMoney(e.amount||0)}`).join("\n")||"—",a.balance>0?t("dueStatus"):t("paid"),formatPdfMoney(a.totalDue),formatPdfMoney(a.totalPaid),formatPdfMoney(a.balance)]);
 const headers=acc
  ?["#",t("dueReceiptNo"),t("date"),t("type"),t("dueTotalCredit"),t("dueTotalCollected"),t("dueRunningBal")]
  :["#",t("customerName"),t("mobile"),t("dueEntryDates"),t("status"),t("dueTotalCredit"),t("dueTotalCollected"),t("dueCurrentBalance")];
 const sandbox=document.createElement("div");
 sandbox.style.cssText=`position:fixed;left:-10000px;top:0;z-index:-1;pointer-events:none;background:#fff;width:${acc?794:1123}px;padding:34px;box-sizing:border-box;font-family:'Noto Sans Bengali','Hind Siliguri',Arial,sans-serif;color:#000;font-weight:700;`;
 const colWidths=acc?[5,18,16,14,16,16,15]:[4,14,12,26,8,12,12,12];
 const tableRows=rows.map((r,ri)=>`<tr style="background:${ri%2?"#e8eef7":"#ffffff"}">${r.map(c=>`<td style="border:1.5px solid #64748b;padding:9px 6px;font-size:14px;line-height:1.45;font-weight:700;color:#000;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(c).replace(/\n/g,"<br>")}</td>`).join("")}</tr>`).join("");
 sandbox.innerHTML=`
  <div style="border-bottom:3px solid #1d4ed8;padding-bottom:10px;margin-bottom:14px;">
   <h2 style="margin:0;color:#000;font-size:26px;font-weight:800;">${escapeHtml(shop.shopName)}</h2>
   <div style="font-size:16px;color:#111;font-weight:700;margin-top:4px;">${escapeHtml(title)} · ${escapeHtml(formatPdfDate(new Date()))}</div>
  </div>
  <div style="display:flex;gap:12px;margin-bottom:14px;font-size:14.5px;font-weight:800;color:#000;">
   <div style="flex:1;padding:10px 12px;background:#fff1f2;border:1.5px solid #9f1239;border-radius:8px;">${escapeHtml(t("dueTotalOutstanding"))}: <strong>${escapeHtml(formatPdfMoney(acc?acc.balance:sum.totalOutstanding))}</strong></div>
   <div style="flex:1;padding:10px 12px;background:#fff7ed;border:1.5px solid #9a3412;border-radius:8px;">${escapeHtml(t("dueTotalCredit"))}: <strong>${escapeHtml(formatPdfMoney(acc?acc.totalDue:sum.totalDue))}</strong></div>
   <div style="flex:1;padding:10px 12px;background:#ecfdf5;border:1.5px solid #065f46;border-radius:8px;">${escapeHtml(t("dueTotalCollected"))}: <strong>${escapeHtml(formatPdfMoney(acc?acc.totalPaid:sum.totalPaid))}</strong></div>
  </div>
  <table style="width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;"><colgroup>${colWidths.map(w=>`<col style="width:${w}%">`).join("")}</colgroup>
   <thead><tr>${headers.map(h=>`<th style="border:1.5px solid #0b3d91;background:#0b3d91;color:#fff;padding:10px 6px;font-size:13.5px;font-weight:800;line-height:1.4;text-align:left;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(h)}</th>`).join("")}</tr></thead>
   <tbody>${tableRows||`<tr><td colspan="7" style="text-align:center;padding:16px;border:1.5px solid #64748b;font-size:16px;font-weight:800;color:#000;">${escapeHtml(t("noDues"))}</td></tr>`}</tbody>
  </table>`;
 document.body.appendChild(sandbox);
 try{
  if(document.fonts?.ready)await document.fonts.ready;
  if(!jsPDF||typeof window.html2canvas!=="function"){
   const canvases=drawTableReportCanvases({shopName:shop.shopName,title,headers,rows,summaryLines:[`${t("dueTotalOutstanding")}: ${formatPdfMoney(acc?acc.balance:sum.totalOutstanding)}`,`${t("dueTotalCredit")}: ${formatPdfMoney(acc?acc.totalDue:sum.totalDue)} · ${t("dueTotalCollected")}: ${formatPdfMoney(acc?acc.totalPaid:sum.totalPaid)}`],colWidths});
   const safeName2=acc?acc.name.replace(/[^\w\u0980-\u09FF-]+/g,"_"):"All";
   downloadBlobFile(canvasPagesToPdfBlob(canvases),"application/pdf",`Due_Ledger_${safeName2}_${new Date().toISOString().slice(0,10)}.pdf`);
   showToast(language==="en"?"PDF report downloaded":"PDF রিপোর্ট ডাউনলোড হয়েছে","success");
   return;
  }
  const pdf=new jsPDF({orientation:acc?"portrait":"landscape",unit:"mm",format:"a4"});
  if(typeof window.html2canvas==="function"){
   const pw=acc?794:1123;const canvas=await window.html2canvas(sandbox,{scale:3,backgroundColor:"#ffffff",useCORS:true,logging:false,width:pw,windowWidth:pw});
   addCanvasPaged(pdf,canvas,acc?210:297,acc?297:210);
  }else if(typeof pdf.autoTable==="function"){
   pdf.text(title,14,16);
   pdf.autoTable({head:[headers],body:rows,startY:22});
  }
  const safeName=acc?acc.name.replace(/[^\w\u0980-\u09FF-]+/g,"_"):"All";
  pdf.save(`Due_Ledger_${safeName}_${new Date().toISOString().slice(0,10)}.pdf`);
 }catch(err){showToast(t("pdfError")+(err?.message||err),"error")}
 finally{sandbox.remove()}
}
async function downloadDueReceiptPdf(){
 const paper=$("due-receipt-paper");
 await ensurePdfLibs();
 const {jsPDF}=window.jspdf||{};
 if(!paper||!jsPDF){window.print();return}
 try{
  if(typeof window.html2canvas!=="function"){
   // Never save a blank PDF: fall back to print dialog with a clear note.
   showToast(language==="en"?"PDF library could not load — opening print instead.":"PDF লাইব্রেরি লোড হয়নি — প্রিন্ট খুলছে, সেখান থেকে PDF সেভ করুন।","warning",4500);
   window.print();return;
  }
  const pdf=new jsPDF({orientation:"portrait",unit:"mm",format:"a5"});
  if(typeof window.html2canvas==="function"){
   const canvas=await window.html2canvas(paper,{scale:3,backgroundColor:"#ffffff",useCORS:true,logging:false,onclone:doc=>{const el=doc.getElementById("due-receipt-paper");if(el){el.style.width="559px";el.style.maxWidth="559px";el.style.boxSizing="border-box";el.style.overflowWrap="anywhere"}}});
   addCanvasFitToPage(pdf,canvas,148,210);
  }
  const rc=activeDueReceiptCtx?.receiptNo||"receipt";
  pdf.save(`${rc}.pdf`);
 }catch(err){showToast(t("pdfError")+(err?.message||err),"error")}
}
$("due-page-receive-pay-btn")?.addEventListener("click",()=>openDuePayModal(""));
$("due-view-tabs")?.addEventListener("click",e=>{
 const btn=e.target.closest(".due-view-tab");if(!btn)return;
 dueActiveTab=btn.dataset.dueTab==="transactions"?"transactions":"accounts";
 document.querySelectorAll("#due-view-tabs .due-view-tab").forEach(b=>{
  const on=b===btn;b.classList.toggle("active",on);b.setAttribute("aria-selected",on?"true":"false");
 });
 renderDue(moduleData.due||[]);
});
["due-search","due-status-filter","due-period-filter"].forEach(id=>{
 $(id)?.addEventListener(id==="due-search"?"input":"change",()=>renderDue(moduleData.due||[]));
});
$("due-export-csv")?.addEventListener("click",exportDueCsv);
$("due-export-excel")?.addEventListener("click",exportDueExcel);
$("due-export-pdf")?.addEventListener("click",()=>exportDuePdf(""));
$("due-pay-close-x")?.addEventListener("click",closeDuePayModal);
$("due-pay-cancel-btn")?.addEventListener("click",closeDuePayModal);
$("due-pay-amount")?.addEventListener("input",updateDuePayPreview);
$("due-pay-name")?.addEventListener("input",()=>{
 const acc=findDueAccountByKeyOrName("",$("due-pay-name").value,$("due-pay-phone").value);
 activeDuePayMaxBal=acc?.balance||0;
 const balBox=$("due-pay-balance-box");
 if(balBox){balBox.hidden=!acc;if($("due-pay-current-bal"))$("due-pay-current-bal").textContent=`৳${activeDuePayMaxBal}`;}
 if(acc?.phone&&!$("due-pay-phone").value)$("due-pay-phone").value=acc.phone;
 updateDuePayPreview();
});
$("due-pay-full-btn")?.addEventListener("click",()=>{
 if(activeDuePayMaxBal>0&&$("due-pay-amount"))$("due-pay-amount").value=String(activeDuePayMaxBal);
 updateDuePayPreview();
});
$("due-pay-form")?.addEventListener("submit",async e=>{
 e.preventDefault();if(!requireLogin())return;
 const name=String($("due-pay-name")?.value||"").trim();
 const phone=cleanPhone($("due-pay-phone")?.value||"");
 const amount=Math.round((+$("due-pay-amount")?.value||0)*100)/100;
 const paymentMethod=normalizePaymentMethod($("due-pay-method")?.value||"cash");
 const note=String($("due-pay-note")?.value||"").trim();
 const dateRaw=$("due-pay-date")?.value||"";
 const nowDate=new Date();
 const isCurrentMin=dateRaw===toLocalDateTimeValue(nowDate);
 const paidAt=isCurrentMin?nowDate.toISOString():(dateRaw&&!Number.isNaN(Date.parse(dateRaw))?new Date(dateRaw).toISOString():nowDate.toISOString());
 if(!name||!(amount>0)){showToast(t("invalidAmount"),"warning");return}
 const overpay=Math.max(0,Math.round((amount-(activeDuePayMaxBal||0))*100)/100);
 if(activeDuePayMaxBal>0&&overpay>0){
  const ok=await showConfirmDialog(language==="en"?`This is ৳${overpay} more than the due balance. The extra amount will stay as advance/credit for this customer. Continue?`:`বাকির চেয়ে ৳${overpay} বেশি জমা হচ্ছে। বাড়তি টাকা এই কাস্টমারের অগ্রিম/জমা হিসেবে থাকবে। চালিয়ে যাবেন?`);
  if(!ok)return;
 }
 const receiptNo=window.SeraDueLedger?.generateReceiptNo?window.SeraDueLedger.generateReceiptNo("payment",paidAt):`PAY-${Date.now()}`;
 const btn=$("due-pay-submit-btn");if(btn)btn.disabled=true;
 try{
  const ref=await addDoc(collection(db,"dueLedger"),{
   uid:currentUser.uid,name,phone,amount,
   status:"paid",entryType:"payment",paymentMethod,
   note:[note,overpay>0?(language==="en"?`Advance/credit: ৳${overpay}`:`অগ্রিম/জমা: ৳${overpay}`):""].filter(Boolean).join(" · ")||(language==="en"?"Due payment received":"বাকি পরিশোধ জমা"),
   receiptNo,sourceColl:"duePayment",sourceId:"",paidAt,createdAt:paidAt
  });
  if(paymentMethod==="bkash"||paymentMethod==="nagad"){
   try{await recordWalletPayment({method:paymentMethod,customerName:name,phone,amount,note:note||"Due payment",sourceColl:"dueLedger",sourceId:ref?.id||""})}catch{}
  }
  closeDuePayModal();
  const rem=Math.max(0,Math.round((activeDuePayMaxBal-amount)*100)/100);
  showToast(activeDuePayMaxBal>0?`${name} — ৳${amount} জমা হয়েছে · ${t("dueCurrentBalance")}: ৳${rem}`:`${name} — ${t("duePaymentSaved")} (৳${amount})`,"success",3600);
 }catch(err){alert(t("actionFailed")+err.message)}
 finally{if(btn)btn.disabled=false}
});
$("due-statement-close-x")?.addEventListener("click",closeDueStatementModal);
$("due-edit-close-x")?.addEventListener("click",closeDueEditModal);
$("due-edit-cancel-btn")?.addEventListener("click",closeDueEditModal);
$("due-edit-type")?.addEventListener("change",e=>{
 if(e.target.value==="due"&&$("due-edit-method"))$("due-edit-method").value="due";
 else if(e.target.value==="payment"&&$("due-edit-method")?.value==="due")$("due-edit-method").value="cash";
});
$("due-edit-form")?.addEventListener("submit",async e=>{
 e.preventDefault();if(!requireLogin())return;
 const docId=$("due-edit-id")?.value||"";if(!docId)return;
 const entryType=$("due-edit-type")?.value==="payment"?"payment":"due";
 const name=String($("due-edit-name")?.value||"").trim();
 const phone=cleanPhone($("due-edit-phone")?.value||"");
 const amount=Math.max(0,Math.round((+$("due-edit-amount")?.value||0)*100)/100);
 const paymentMethod=entryType==="payment"?normalizePaymentMethod($("due-edit-method")?.value||"cash"):"due";
 const note=String($("due-edit-note")?.value||"").trim();
 const dateRaw=$("due-edit-date")?.value||"";
 const updatedAt=new Date().toISOString();
 const btn=$("due-edit-submit-btn");if(btn)btn.disabled=true;
 try{
  const patch={name,phone,amount,entryType,status:entryType==="payment"?"paid":"due",paymentMethod,note,updatedAt};
  if(dateRaw&&!Number.isNaN(Date.parse(dateRaw))&&entryType==="payment"){patch.paidAt=new Date(dateRaw).toISOString();}
  await updateDoc(doc(db,"dueLedger",docId),patch);
  closeDueEditModal();
  showToast(t("dueUpdatedMsg"),"success",2600);
 }catch(err){alert(t("actionFailed")+err.message)}
 finally{if(btn)btn.disabled=false}
});
$("due-receipt-close-x")?.addEventListener("click",closeDueReceiptModal);
window.addEventListener("click",e=>{
 if(e.target===$("due-pay-modal"))closeDuePayModal();
 if(e.target===$("due-statement-modal"))closeDueStatementModal();
 if(e.target===$("due-edit-modal"))closeDueEditModal();
 if(e.target===$("due-receipt-modal"))closeDueReceiptModal();
});
document.addEventListener("click",async e=>{
 const dueCustBtn=e.target.closest(".due-cust-link, .due-stmt-btn");
 if(dueCustBtn&&dueCustBtn.dataset.key){openDueStatementModal(dueCustBtn.dataset.key);return}
 const dueCustomerPdf=e.target.closest(".due-customer-pdf-btn");
 if(dueCustomerPdf&&dueCustomerPdf.dataset.key){exportDuePdf(dueCustomerPdf.dataset.key);return}
 const dueRecPay=e.target.closest(".due-receive-btn");
 if(dueRecPay&&dueRecPay.dataset.key){openDuePayModal(dueRecPay.dataset.key);return}
 const dueEditBtn=e.target.closest(".due-edit-btn");
 if(dueEditBtn&&dueEditBtn.dataset.id){openDueEditModal(dueEditBtn.dataset.id);return}
 const dueReceiptBtn=e.target.closest(".due-receipt-btn");
 if(dueReceiptBtn){openDueReceiptModal({entryId:dueReceiptBtn.dataset.id||"",accountKey:dueReceiptBtn.dataset.key||""});return}
 const dueCopyRemind=e.target.closest(".due-copy-remind-btn");
 if(dueCopyRemind&&dueCopyRemind.dataset.key){
  const acc=findDueAccountByKeyOrName(dueCopyRemind.dataset.key);
  if(acc){
   const shop=getDueShopMeta();
   const msg=window.SeraDueLedger?.buildReminderMessage?window.SeraDueLedger.buildReminderMessage({customerName:acc.name,balance:acc.balance,totalDue:acc.totalDue,totalPaid:acc.totalPaid,shopName:shop.shopName,shopPhone:shop.shopPhone,lang:language}):"";
   copyDueReminderText(msg);
  }
  return;
 }
 if(e.target.closest("#due-stmt-pdf-btn")){exportDuePdf(e.target.closest("#due-stmt-pdf-btn").dataset.key||"");return}
 if(e.target.closest("#due-receipt-print-btn")){
  document.body.classList.add("printing-due-receipt");
  window.print();
  setTimeout(()=>document.body.classList.remove("printing-due-receipt"),500);
  return;
 }
 if(e.target.closest("#due-receipt-pdf-btn")){downloadDueReceiptPdf();return}
 if(e.target.closest("#due-receipt-copy-btn")){copyDueReminderText(activeDueReceiptCtx?.msg||"");return}
 const wsDownloadBtn=e.target.closest(".ws-doc-download");
 if(wsDownloadBtn){
  if(!requireLogin())return;
  try{
   const docUrl=wsDownloadBtn.dataset.url||"";
   let blob=null;
   if(docUrl.startsWith("idb://")){
    blob=await cloudIdbGetBlob(docUrl.slice(6));
    if(!blob)throw new Error("File not found in browser storage");
   }else{
    const res=await fetch(docUrl,{headers:workspaceHeaders()});
    if(!res.ok)throw new Error("Download failed");
    blob=await res.blob();
   }
   const url=URL.createObjectURL(blob);
   const a=document.createElement("a");a.href=url;a.download=wsDownloadBtn.dataset.name||"document.docx";a.style.display="none";document.body.appendChild(a);a.click();a.remove();
   setTimeout(()=>URL.revokeObjectURL(url),4000);
  }catch(err){alert(t("actionFailed")+err.message)}
  return;
 }
 const button=e.target.closest(".small-btn.danger");if(!button)return;
 try{
  if(button.dataset.schoolQuestionId){
   if(await showConfirmDialog(t("deletePrompt"),{danger:true}))await deleteDoc(doc(db,"schoolFormQuestions",button.dataset.schoolQuestionId));
   return;
  }
  if(!button.dataset.coll||!(await showConfirmDialog(t("deletePrompt"),{danger:true})))return;
  if(button.dataset.coll==="schoolDocuments"&&button.dataset.storagePath){
   const sp=button.dataset.storagePath;
   if(sp.startsWith("idbDocs/")){try{await cloudIdbDeleteBlob(sp.slice(8))}catch{}}
   else if(!isWorkspaceMode()&&!sp.startsWith("workspaceDocs/")&&(await ensureFirebaseStorage())){try{await deleteObject(ref(storage,sp))}catch{}}
  }
  await deleteDoc(doc(db,button.dataset.coll,button.dataset.id));
 }catch(err){alert(t("actionFailed")+err.message)}
});

function label(x,coll){if(coll==="computerServices"&&x==="type")return t("printType");return({name:t("name"),schoolName:t("schoolName"),phone:t("phone"),details:t("details"),price:t("price"),className:t("className"),fee:t("fee"),type:t("type"),qty:t("orderQuantity"),advance:t("advanceAmount"),dueAmount:t("dueAmount"),status:t("orderStatus"),paymentMethod:t("paymentMethod")}[x]||x)}
function serviceStatusLabel(v){return v==="done"?t("statusDone"):v==="delivered"?t("statusDelivered"):t("statusPending")}
function buildServiceReceiptHtml(coll,id){
 const item=getRecordArrayByColl(coll).find(x=>x.id===id);
 if(!item)return"";
 const total=Math.max(0,+item.price||+item.fee||0);
 const adv=Math.max(0,+item.advance||0);
 const due=item.dueAmount!=null?Math.max(0,+item.dueAmount||0):Math.max(0,total-adv);
 const stat=serviceStatusLabel(item.status||"pending");
 const title=coll==="computerServices"?t("computer"):coll==="schoolStudents"?t("school"):t("print");
 const shopName=($("business-name")?.value||"").trim()||t("appTitle");
 const shopPhone=($("business-phone")?.value||"").trim();
 const shopAddr=($("business-address")?.value||"").trim();
 const metaLine=[shopPhone?`মোবাইল: ${shopPhone}`:"",shopAddr].filter(Boolean).join(" · ");
 return `<!DOCTYPE html><html lang="bn"><head><meta charset="utf-8"><title>${escapeHtml(t("printReceipt"))} - ${escapeHtml(item.name||"Receipt")}</title><style>body{font-family:'Noto Sans Bengali','Hind Siliguri',system-ui,sans-serif;padding:24px;color:#000;font-weight:700;max-width:640px;margin:0 auto;}h2{margin:0 0 6px;color:#000;font-size:26px;font-weight:800;}p{margin:6px 0;font-size:16px;color:#111;font-weight:700;}table{width:100%;border-collapse:collapse;margin:18px 0;}th,td{padding:12px;border:1.5px solid #64748b;text-align:left;font-size:16px;line-height:1.5;color:#000;font-weight:700;}th{background:#e8eef7;color:#000;width:36%;font-weight:800;}.badge{padding:4px 10px;border-radius:6px;font-size:15px;font-weight:800;display:inline-block;background:#e2e8f0;color:#000;}</style></head><body>
 <h2>${escapeHtml(shopName)}</h2>
 ${metaLine?`<p>${escapeHtml(metaLine)}</p>`:""}
 <p><b>${escapeHtml(title)}</b> · ডিজিটাল রসিদ / চালান</p>
 <p><b>${escapeHtml(t("date"))}:</b> ${escapeHtml(formatDate(item.createdAt||new Date().toISOString()))}</p>
 <table>
 <tr><th>${escapeHtml(t("name"))}</th><td><b>${escapeHtml(item.name||"N/A")}</b></td></tr>
 ${item.schoolName?`<tr><th>${escapeHtml(t("schoolName"))}</th><td>${escapeHtml(item.schoolName)}</td></tr>`:""}
 ${item.className?`<tr><th>${escapeHtml(t("class"))}</th><td>${escapeHtml(item.className)}</td></tr>`:""}
 <tr><th>${escapeHtml(t("phone"))}</th><td>${escapeHtml(item.phone||"—")}</td></tr>
 <tr><th>${escapeHtml(t("details"))}</th><td>${escapeHtml(item.details||item.type||item.schoolName||"—")}</td></tr>
 <tr><th>${escapeHtml(t("price"))}</th><td><b>৳${total.toFixed(2)}</b></td></tr>
 <tr><th>${escapeHtml(t("advanceAmount"))}</th><td>৳${adv.toFixed(2)}</td></tr>
 <tr><th>${escapeHtml(t("dueAmount"))}</th><td><span style="color:${due>0?"#dc2626":"#16a34a"};font-weight:700">৳${due.toFixed(2)}</span></td></tr>
 <tr><th>${escapeHtml(t("orderStatus"))}</th><td><span class="badge">${escapeHtml(stat)}</span></td></tr>
 <tr><th>${escapeHtml(t("paymentMethod"))}</th><td>${escapeHtml(item.paymentMethod||"cash")}</td></tr>
 </table>
 <p style="margin-top:28px;text-align:center;font-size:15px;color:#111;font-weight:700;">ধন্যবাদ! পুনরায় আসার আমন্ত্রণ।</p>
 </body></html>`;
}
function printServiceReceipt(coll,id){
 const html=buildServiceReceiptHtml(coll,id);
 if(!html)return;
 const iframe=document.createElement("iframe");
 iframe.style.cssText="position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
 document.body.appendChild(iframe);
 const docRef=iframe.contentWindow?.document;
 if(!docRef){iframe.remove();return;}
 docRef.open();
 docRef.write(html);
 docRef.close();
 setTimeout(()=>{
  try{iframe.contentWindow?.focus();iframe.contentWindow?.print();}catch{}
  setTimeout(()=>{try{iframe.remove()}catch{}},3000);
 },180);
}
function downloadServiceReceipt(coll,id){
 const html=buildServiceReceiptHtml(coll,id);
 if(!html)return;
 const fileName=`receipt-${coll}-${String(id||"item").slice(0,12)}.html`;
 const blob=new Blob([html],{type:"text/html;charset=utf-8;"});
 const url=URL.createObjectURL(blob);
 const a=document.createElement("a");
 a.href=url;a.download=fileName;a.style.display="none";
 document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),4000);
 showToast(language==="en"?`Receipt downloaded: ${fileName}`:`রসিদ ডাউনলোড হয়েছে: ${fileName}`,"success",3200);
}
document.addEventListener("click",e=>{
 const printBtn=e.target.closest(".receipt-print-btn");
 if(printBtn){printServiceReceipt(printBtn.dataset.receiptColl,printBtn.dataset.receiptId);return;}
 const dlBtn=e.target.closest(".receipt-download-btn");
 if(dlBtn){downloadServiceReceipt(dlBtn.dataset.receiptColl,dlBtn.dataset.receiptId);}
});
document.addEventListener("change",async e=>{
 const sel=e.target.closest(".service-status-select");
 if(!sel)return;
 const coll=sel.dataset.coll||"",id=sel.dataset.id||"",val=sel.value||"pending";
 if(!coll||!id||!requireLogin())return;
 const prevVal=sel.dataset.prevVal||"pending";
 sel.disabled=true;
 try{
  await updateDoc(doc(db,coll,id),{status:val});
  sel.dataset.prevVal=val;
  showToast(language==="en"?`Status updated: ${serviceStatusLabel(val)}`:`অবস্থা আপডেট হয়েছে: ${serviceStatusLabel(val)}`,"success",2600);
 }catch(err){
  sel.value=prevVal;
  showToast(t("actionFailed")+(err?.message||"Error"),"error",4500);
 }finally{
  sel.disabled=false;
 }
});
function renderStatusSelectHtml(coll,id,currentStatus){
 const st=["pending","done","delivered"].includes(currentStatus)?currentStatus:"pending";
 return `<select class="service-status-select" data-coll="${escapeHtml(coll)}" data-id="${escapeHtml(id)}" data-prev-val="${st}" aria-label="${escapeHtml(t("orderStatus"))}" style="min-height:30px;padding:3px 6px;border-radius:6px;border:1px solid #cbd5e1;font-size:12px"><option value="pending"${st==="pending"?" selected":""}>${escapeHtml(t("statusPending"))}</option><option value="done"${st==="done"?" selected":""}>${escapeHtml(t("statusDone"))}</option><option value="delivered"${st==="delivered"?" selected":""}>${escapeHtml(t("statusDelivered"))}</option></select>`;
}

function isPageBasedComputerService(name){return /Printing|Photocopy|Typing and Printing|All Print/.test(name)}
function updateComputerPrice(){
 const pageBased=isPageBasedComputerService($("cs-name").value),colorSelect=$("cs-color"),quantityInput=$("cs-qty"),priceInput=$("cs-price");
 colorSelect.hidden=false;quantityInput.hidden=false;
 colorSelect.disabled=!pageBased;quantityInput.disabled=!pageBased;quantityInput.required=pageBased;
 [colorSelect,quantityInput].forEach(el=>{el.title=pageBased?"":"প্রিন্ট/ফটোকপি সার্ভিস বাছলে এই ঘর চালু হবে";el.closest(".form-field")?.classList.toggle("is-disabled",!pageBased);});
 priceInput.readOnly=pageBased;
 priceInput.placeholder=t(pageBased?"totalPrice":"price");
 if(pageBased){
  const qty=Number(quantityInput.value),rate=colorSelect.value==="color"?10:5;
  priceInput.value=Number.isInteger(qty)&&qty>0?qty*rate:"";
 }
}
function cleanPhone(v){return v.replace(/[^\d+]/g,"")}
function normalizeBarcode(v){const bn="০১২৩৪৫৬৭৮৯";return String(v??"").replace(/[০-৯]/g,d=>String(bn.indexOf(d))).replace(/[\s-]/g,"").toUpperCase()}
function formatDate(v){if(!v)return "—";const d=new Date(v);return Number.isNaN(d.getTime())?String(v):d.toLocaleString(language==="en"?"en-US":"bn-BD",{day:"2-digit",month:"2-digit",year:"numeric",hour:"numeric",minute:"2-digit"})}
function escapeHtml(v){return String(v??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[m]))}
function sanitizeImageUrl(raw){
 const s=String(raw||"").trim();
 if(!s)return"";
 if(s===DEFAULT_AVATAR_SVG)return s;
 if(/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i.test(s))return s;
 if(/^\.?\/[a-z0-9_.\-\/]+\.(?:png|jpe?g|webp|gif|svg)$/i.test(s)&&!s.includes(".."))return s;
 try{
  const u=new URL(s,location.origin);
  if(u.protocol==="https:")return u.href;
  if(u.origin===location.origin&&u.pathname.startsWith("/api/cloud/"))return u.href;
 }catch{}
 return"";
}
function sanitizeNavUrl(raw){
 const s=String(raw||"").trim();
 if(!s)return"";
 try{
  const u=new URL(s,location.origin);
  if(["https:","http:","mailto:","tel:"].includes(u.protocol))return u.href;
 }catch{}
 return"";
}

$("settings-form").addEventListener("submit",async e=>{
 e.preventDefault();if(!requireLogin())return;
 try{
  await onlineSettingsReady;
  const previous={onlineEnabled,onlineDistrict};
  const enabled=$("online-publish-enabled").checked,district=$("online-publish-district").value||onlineDistrict||"all";
  const businessBkash=cleanPhone($("business-bkash")?.value||""),businessBkashType=$("business-bkash-type")?.value||"Personal";
  const businessNagad=cleanPhone($("business-nagad")?.value||""),businessNagadType=$("business-nagad-type")?.value||"Personal";
  const shopCheck=CH?CH.validateShopSettings({businessWhatsapp:$("business-whatsapp")?.value||"",businessHours:$("business-hours")?.value||"",facebookUrl:$("business-facebook")?.value||""}):{ok:true,errors:{},values:{businessWhatsapp:"",businessHours:"",facebookUrl:""}};
  if(!shopCheck.ok){
   const msg=Object.values(shopCheck.errors)[0]||"সেটিং যাচাই করা যায়নি।";
   settingsStatusKey="";$("settings-status").textContent=msg;alert(msg);return;
  }
  const data={showExactStock:Boolean($("business-show-exact-stock")?.checked),businessName:$("business-name").value,businessPhone:cleanPhone($("business-phone").value),businessAddress:$("business-address").value,businessWhatsapp:shopCheck.values.businessWhatsapp,businessHours:shopCheck.values.businessHours,facebookUrl:shopCheck.values.facebookUrl,businessBkash,businessBkashType,businessNagad,businessNagadType,onlineEnabled:enabled,onlineDistrict:district,...(currentShopType?{shopType:currentShopType}:{})};
  await saveBusinessSettings(data);
  shopPaymentSettings={
   ...shopPaymentSettings,
   bkash:businessBkash,bkashType:businessBkashType,
   bkashVerified:shopPaymentSettings.bkash===businessBkash?shopPaymentSettings.bkashVerified:false,
   nagad:businessNagad,nagadType:businessNagadType,
   nagadVerified:shopPaymentSettings.nagad===businessNagad?shopPaymentSettings.nagadVerified:false
  };
  updateSellModalWalletInfo();
  renderWalletVerificationState();
  try{
   if(enabled)await syncOnlineListings(currentUser.uid,true,district);
  }catch(error){
   try{
    await saveBusinessSettings({...data,onlineEnabled:previous.onlineEnabled,onlineDistrict:previous.onlineDistrict});
    if(previous.onlineEnabled)await syncOnlineListings(currentUser.uid,true,previous.onlineDistrict||"all");
    onlineEnabled=previous.onlineEnabled;onlineDistrict=previous.onlineDistrict||"all";
    $("online-publish-enabled").checked=onlineEnabled;$("online-publish-district").value=onlineDistrict;$("online-publish-district").disabled=!onlineEnabled;
    settingsStatusKey="";$("settings-status").textContent=t("onlinePublishError")+friendlyDataError(error);
   }catch(rollbackError){
    console.error("Could not restore online listings after a failed settings save:",rollbackError);
    settingsStatusKey="";$("settings-status").textContent=t("onlinePublishError")+friendlyDataError(error);
   }
   return;
  }
  onlineEnabled=enabled;onlineDistrict=district;onlineSettingsReady=Promise.resolve();
  settingsStatusKey="settingsSaved";
  $("settings-status").textContent=t("settingsSaved")+" "+t(enabled?"onlineProductsPublished":"onlineProductsUnpublished");
  showToast(t("settingsSaved"),"success");
 }catch(error){
  settingsStatusKey="";$("settings-status").textContent=t("onlineSettingsError")+friendlyDataError(error);
  alert(t("onlineSettingsError")+friendlyDataError(error));
 }
});
$("delete-all-data-btn").addEventListener("click",async e=>{
 if(!requireLogin())return;
 if(!(await showConfirmDialog(t("deleteAllConfirm"),{danger:true})))return;
 const button=e.currentTarget,status=$("delete-all-data-status");
 button.disabled=true;deleteAllStatusKey="deletingData";status.textContent=t(deleteAllStatusKey);
 try{
  const collections=["products","sales","dueLedger","bkashTransactions","nagadTransactions","computerServices","schoolStudents","schoolFormQuestions","schoolDocuments","printOrders"];
  for(const name of collections){
   const snapshot=await getDocs(query(collection(db,name),where("uid","==",currentUser.uid)));
   if(name==="schoolDocuments"&&!isWorkspaceMode()&&(await ensureFirebaseStorage())){
    for(const item of snapshot.docs){const filePath=item.data().storagePath;if(filePath&&!String(filePath).startsWith("workspaceDocs/"))await deleteObject(ref(storage,filePath))}
   }
   for(let index=0;index<snapshot.docs.length;index+=500){
    const batch=writeBatch(db);
    snapshot.docs.slice(index,index+500).forEach(item=>batch.delete(item.ref));
    await batch.commit();
   }
  }
  const lockedShop=(currentUser?.uid&&getSavedShopType(currentUser.uid))||dbShopTypeLoaded||currentShopType;
  await saveBusinessSettings({
   businessName:"",businessPhone:"",businessAddress:"",businessWhatsapp:"",businessHours:"",facebookUrl:"",
   businessBkash:"",businessBkashType:"Personal",businessBkashVerified:false,businessBkashVerifiedAt:"",
   businessNagad:"",businessNagadType:"Personal",businessNagadVerified:false,businessNagadVerifiedAt:"",
   bkashOpeningBalance:0,bkashCommissionRate:4.1,nagadOpeningBalance:0,nagadCommissionRate:4.1,
   onlineEnabled:false,onlineDistrict:"",
   ...(lockedShop==="studio"||lockedShop==="grocery"?{shopType:lockedShop}:{})
  });
  $("business-name").value="";$("business-phone").value="";$("business-address").value="";
  if($("business-whatsapp"))$("business-whatsapp").value="";
  if($("business-hours"))$("business-hours").value="";
  if($("business-facebook"))$("business-facebook").value="";
  if($("business-bkash"))$("business-bkash").value="";
  if($("business-bkash-type"))$("business-bkash-type").value="Personal";
  if($("business-nagad"))$("business-nagad").value="";
  if($("business-nagad-type"))$("business-nagad-type").value="Personal";
  shopPaymentSettings={bkash:"",bkashType:"Personal",bkashVerified:false,bkashVerifiedAt:"",nagad:"",nagadType:"Personal",nagadVerified:false,nagadVerifiedAt:""};
  walletAccountingSettings={bkashOpening:0,bkashCommRate:4.1,nagadOpening:0,nagadCommRate:4.1};
  ["bkash","nagad"].forEach(p=>{if($(p+"-opening-input"))$(p+"-opening-input").value="0";if($(p+"-comm-rate-input"))$(p+"-comm-rate-input").value="4.1";});
  renderWalletVerificationState();
  refreshWalletLedgers();
  onlineEnabled=false;onlineDistrict="";onlineSettingsReady=Promise.resolve();
  $("online-publish-enabled").checked=false;$("online-publish-district").value="";$("online-publish-district").disabled=true;
  deleteAllStatusKey="dataDeleted";status.textContent=t(deleteAllStatusKey);
 }catch(error){
  deleteAllStatusKey="deleteFailed";status.textContent=t(deleteAllStatusKey);
  alert(t("deleteError")+error.message);
 }finally{button.disabled=false}
});
async function loadSettings(){
 if($("business-name")&&!$("business-name").value)$("business-name").value=currentUser?.displayName||currentUser?.name||"";
 if($("business-phone")&&!$("business-phone").value)$("business-phone").value=currentUser?.phoneNumber||"";
 const q=query(collection(db,"businessSettings"),where("uid","==",currentUser.uid));const s=await getDocs(q);
 if(!s.empty){
  const x=s.docs[0].data();
  $("business-name").value=x.businessName||currentUser?.displayName||currentUser?.name||"";$("business-phone").value=x.businessPhone||currentUser?.phoneNumber||"";$("business-address").value=x.businessAddress||"";if($("business-show-exact-stock"))$("business-show-exact-stock").checked=x.showExactStock===true;
  if($("business-whatsapp"))$("business-whatsapp").value=x.businessWhatsapp||"";
  if($("business-hours"))$("business-hours").value=CH?CH.sanitizeBusinessHours(x.businessHours):"";
  if($("business-facebook"))$("business-facebook").value=x.facebookUrl||"";
  shopPaymentSettings={
   bkash:x.businessBkash||"",
   bkashType:["Personal","Merchant","Agent"].includes(x.businessBkashType)?x.businessBkashType:"Personal",
   bkashVerified:Boolean(x.businessBkashVerified),
   bkashVerifiedAt:x.businessBkashVerifiedAt||"",
   nagad:x.businessNagad||"",
   nagadType:["Personal","Merchant","Agent"].includes(x.businessNagadType)?x.businessNagadType:"Personal",
   nagadVerified:Boolean(x.businessNagadVerified),
   nagadVerifiedAt:x.businessNagadVerifiedAt||""
  };
  walletAccountingSettings={
   bkashOpening:Number(x.bkashOpeningBalance)||0,
   bkashCommRate:Number.isFinite(Number(x.bkashCommissionRate))?Math.max(0,Number(x.bkashCommissionRate)):4.1,
   nagadOpening:Number(x.nagadOpeningBalance)||0,
   nagadCommRate:Number.isFinite(Number(x.nagadCommissionRate))?Math.max(0,Number(x.nagadCommissionRate)):4.1
  };
  onlineEnabled=Boolean(x.onlineEnabled);onlineDistrict=fullBangladeshDistricts.some(d=>d.value===x.onlineDistrict)?x.onlineDistrict:"all";
  if(isPublicShopId(x.publicShopId))currentPublicShopId=x.publicShopId;
  dbShopTypeLoaded=["studio","grocery"].includes(x.shopType)?x.shopType:"";
  if(dbShopTypeLoaded&&currentUser?.uid)setSavedShopType(currentUser.uid,dbShopTypeLoaded);
 }else{
  $("business-name").value="";$("business-phone").value="";$("business-address").value="";
  if($("business-whatsapp"))$("business-whatsapp").value="";
  if($("business-hours"))$("business-hours").value="";
  if($("business-facebook"))$("business-facebook").value="";
  shopPaymentSettings={bkash:"",bkashType:"Personal",bkashVerified:false,bkashVerifiedAt:"",nagad:"",nagadType:"Personal",nagadVerified:false,nagadVerifiedAt:""};
  walletAccountingSettings={bkashOpening:0,bkashCommRate:4.1,nagadOpening:0,nagadCommRate:4.1};
  onlineEnabled=false;onlineDistrict="all";
  dbShopTypeLoaded="";
 }
 if($("bkash-opening-input"))$("bkash-opening-input").value=String(walletAccountingSettings.bkashOpening);
 if($("bkash-comm-rate-input"))$("bkash-comm-rate-input").value=String(walletAccountingSettings.bkashCommRate);
 if($("nagad-opening-input"))$("nagad-opening-input").value=String(walletAccountingSettings.nagadOpening);
 if($("nagad-comm-rate-input"))$("nagad-comm-rate-input").value=String(walletAccountingSettings.nagadCommRate);
 if($("business-bkash"))$("business-bkash").value=shopPaymentSettings.bkash;
 if($("business-bkash-type"))$("business-bkash-type").value=shopPaymentSettings.bkashType;
 if($("business-nagad"))$("business-nagad").value=shopPaymentSettings.nagad;
 if($("business-nagad-type"))$("business-nagad-type").value=shopPaymentSettings.nagadType;
 $("online-publish-enabled").checked=onlineEnabled;
 $("online-publish-district").value=onlineDistrict||"all";
 $("online-publish-district").disabled=!onlineEnabled;
 updateCustomerPageLink(currentUser?.uid||"");
 settingsStatusKey="settingsSavedForUser";$("settings-status").textContent=t(settingsStatusKey);
 renderWalletVerificationState();
 refreshWalletLedgers();
 syncWalletWebhookLink({forceSync:false});
 scheduleMirrorFirestoreSnapshotToWorkspace();
}

function syncMobileNavActive(page){
 const bottomTabPages=new Set(["dashboard","products","due","ai-agent"]);
 document.querySelectorAll("#mobile-bottom-nav .mobile-bottom-tab[data-page], #mobile-app-drawer .mobile-drawer-item[data-page]").forEach(el=>{
  el.classList.toggle("active",el.dataset.page===page);
 });
 const menuBtn=$("mobile-top-menu-btn");
 if(menuBtn)menuBtn.classList.toggle("active",Boolean(page)&&!bottomTabPages.has(page));
 const botMenuBtn=$("mobile-bottom-menu-btn");
 if(botMenuBtn)botMenuBtn.classList.toggle("active",Boolean(page)&&!bottomTabPages.has(page));
}
function openMobileDrawer(){
 const drawer=$("mobile-app-drawer"),backdrop=$("mobile-drawer-backdrop");
 if(!drawer||!backdrop)return;
 drawer.hidden=false;backdrop.hidden=false;
 $("mobile-top-menu-btn")?.setAttribute("aria-expanded","true");
 $("mobile-bottom-menu-btn")?.setAttribute("aria-expanded","true");
}
function closeMobileDrawer(){
 const drawer=$("mobile-app-drawer"),backdrop=$("mobile-drawer-backdrop");
 if(drawer)drawer.hidden=true;
 if(backdrop)backdrop.hidden=true;
 $("mobile-top-menu-btn")?.setAttribute("aria-expanded","false");
 $("mobile-bottom-menu-btn")?.setAttribute("aria-expanded","false");
}
$("mobile-top-menu-btn")?.addEventListener("click",()=>{$("mobile-app-drawer")?.hidden?openMobileDrawer():closeMobileDrawer()});
$("mobile-bottom-menu-btn")?.addEventListener("click",()=>{pulseNavTap($("mobile-bottom-menu-btn"));$("mobile-app-drawer")?.hidden?openMobileDrawer():closeMobileDrawer()});
$("mobile-top-search-btn")?.addEventListener("click",()=>{
 const open=document.body.classList.toggle("mobile-search-open");
 $("mobile-top-search-btn")?.setAttribute("aria-expanded",open?"true":"false");
 if(open)setTimeout(()=>$("search-input")?.focus(),40);
});
$("mobile-top-pdf-btn")?.addEventListener("click",()=>{downloadPdfBtn?.click()});
$("mobile-quick-more-btn")?.addEventListener("click",()=>{openMobileDrawer()});
$("mob-due-chip-btn")?.addEventListener("click",()=>{showPage("due")});
$("mob-bkash-pill-btn")?.addEventListener("click",()=>{showPage("bkash")});
$("mob-nagad-pill-btn")?.addEventListener("click",()=>{showPage("nagad")});
$("mobile-drawer-sub-btn")?.addEventListener("click",()=>{closeMobileDrawer();openSubPayModal(false);});
$("mobile-drawer-close-btn")?.addEventListener("click",closeMobileDrawer);
$("mobile-drawer-backdrop")?.addEventListener("click",closeMobileDrawer);
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("mobile-app-drawer")?.hidden)closeMobileDrawer()});
document.querySelectorAll("#mobile-bottom-nav [data-page], #mobile-app-drawer [data-page], #mobile-quick-grid .mob-quick-tile[data-page]").forEach(item=>{
 item.addEventListener("click",e=>{
  if(!item.dataset.page)return;
  e.preventDefault();
  pulseNavTap(item);
  showPage(item.dataset.page);
 });
});
$("mobile-drawer-theme-btn")?.addEventListener("click",()=>{
 theme=DESIGN_STYLE_ORDER[(DESIGN_STYLE_ORDER.indexOf(theme)+1)%DESIGN_STYLE_ORDER.length];
 applyTheme();
});
$("mobile-drawer-lang-btn")?.addEventListener("click",()=>{
 language=language==="en"?"bn":"en";
 localStorage.setItem("sera-language",language);
 applyLanguage();
});
$("mobile-drawer-logout-btn")?.addEventListener("click",()=>{
 closeMobileDrawer();
 logoutBtn?.click();
});

function syncMobileTableLabels(table){
 if(!table)return;
 const headers=Array.from(table.querySelectorAll("thead th")).map(th=>th.textContent.trim());
 if(!headers.length)return;
 table.querySelectorAll("tbody tr").forEach(tr=>{
  const cells=Array.from(tr.children).filter(el=>el.tagName==="TD");
  if(cells.length===1&&cells[0].hasAttribute("colspan")){
   cells[0].removeAttribute("data-label");
   return;
  }
  cells.forEach((td,idx)=>{
   const headerText=headers[idx]||"";
   if(headerText)td.dataset.label=headerText;
   else td.removeAttribute("data-label");
  });
 });
 table.querySelectorAll("tfoot tr.total-row").forEach(tr=>{
  let colOffset=0;
  Array.from(tr.children).filter(el=>el.tagName==="TD").forEach(td=>{
   const span=Math.max(1,parseInt(td.getAttribute("colspan")||"1",10));
   if(span===1&&headers[colOffset]&&td.textContent.trim()){
    td.dataset.label=headers[colOffset];
   }else{
    td.removeAttribute("data-label");
   }
   colOffset+=span;
  });
 });
}
function syncAllMobileTables(){
 document.querySelectorAll("main.main-content table").forEach(syncMobileTableLabels);
}
const mobileTableMain=document.querySelector("main.main-content");
if(mobileTableMain&&typeof MutationObserver!=="undefined"){
 let mobileTableTimer=null;
 const mobileTableObserver=new MutationObserver(()=>{
  if(mobileTableTimer)return;
  mobileTableTimer=requestAnimationFrame(()=>{
   mobileTableTimer=null;
   syncAllMobileTables();
  });
 });
 mobileTableObserver.observe(mobileTableMain,{childList:true,subtree:true});
}
syncAllMobileTables();

let pageLoadBarTimer=null;
function triggerPageLoadBar(durationMs=540){
 const bar=$("page-load-bar");
 if(!bar)return;
 if(pageLoadBarTimer){clearTimeout(pageLoadBarTimer);pageLoadBarTimer=null;}
 bar.classList.remove("is-loading");
 void bar.offsetWidth;
 bar.classList.add("is-loading");
 pageLoadBarTimer=setTimeout(()=>bar.classList.remove("is-loading"),durationMs+40);
}
function renderSkeletonCards(container,count=4,withMedia=false){
 if(!container)return;
 container.replaceChildren();
 for(let i=0;i<count;i++){
  const card=document.createElement("div");
  card.className="skeleton-card";
  card.setAttribute("aria-hidden","true");
  if(withMedia){
   const m=document.createElement("div");m.className="skeleton-line is-media";card.appendChild(m);
  }
  const l1=document.createElement("div");l1.className="skeleton-line is-title";
  const l2=document.createElement("div");l2.className="skeleton-line";
  const l3=document.createElement("div");l3.className="skeleton-line is-short";
  card.append(l1,l2,l3);
  container.appendChild(card);
 }
}
function dismissBootLoader(){
 const loader=$("app-boot-loader");
 if(document.body.dataset.entryStage==="booting"&&!currentUser&&!isCustomerMode()&&getReturnRoute()&&(!authInitialSettled||restoreWorkspacePromise)){
  let hint="";try{hint=localStorage.getItem("sera-auth-hint")||"";}catch{}
  if(hint==="1"&&!window.__seraDeepLinkWaited){
   // Signed-in deep link: give auth restore more time instead of
   // bouncing through the login screen; ?next= still preserves route.
   window.__seraDeepLinkWaited=true;
   setTimeout(()=>dismissBootLoader(),4000);
   return;
  }
 }
 if(document.body.dataset.entryStage==="booting"&&!isCustomerMode()){
  let shop="";try{shop=localStorage.getItem("sera-shop-type-last")||"";}catch{}
  setEntryStage(currentUser&&(shop==="studio"||shop==="grocery")?"app":"login");
 }
 if(!loader||loader.classList.contains("is-done"))return;
 const currentPageEl=activePageId?$("page-"+activePageId):null;
 const allowMotion=!window.matchMedia("(prefers-reduced-motion: reduce)").matches;
 loader.classList.add("is-done");
 if(currentPageEl&&allowMotion){
  currentPageEl.classList.remove("is-entering-fwd","is-entering-back");
  void currentPageEl.offsetWidth;
  currentPageEl.classList.add("is-entering-fwd");
  setTimeout(()=>currentPageEl.classList.remove("is-entering-fwd"),540);
 }
 setTimeout(()=>{loader.hidden=true;},440);
}
function pulseNavTap(el){
 if(!el)return;
 el.classList.remove("is-tapped");
 void el.offsetWidth;
 el.classList.add("is-tapped");
 setTimeout(()=>el.classList.remove("is-tapped"),400);
}
document.querySelectorAll(".nav-item").forEach(item=>item.addEventListener("click",e=>{if(!item.dataset.page)return;e.preventDefault();pulseNavTap(item);showPage(item.dataset.page)}));
function preloadStudioHub(){const f=$("studio-hub-frame");if(f&&!f.getAttribute("src")&&f.dataset.src)f.setAttribute("src",f.dataset.src);}
document.addEventListener("pointerover",event=>{if(event.target.closest?.('[data-page="studio-hub"]'))preloadStudioHub();},{passive:true});
function showPage(page){
 if(!page)return;
 if(page==="admin"&&!isAdminMenuVisible()){
  if(currentUser)showToast(t("adminGmailOnlyBlocked"),"warning",3200);
  page="dashboard";
 }else if(currentShopType&&!isPageAllowedInShop(page,currentShopType)){
  showToast(t("shopStudioOnlyBlocked"),"warning",3200);
  page="dashboard";
 }
 if(currentUser&&subscriptionState.locked&&page!=="admin"){
  openSubPayModal(true);
  return;
 }
 if(page!=="barcode"&&barcodeScanning)stopBarcodeScanner();
 closeMobileDrawer();
 const targetPageEl=$("page-"+page);
 if(!targetPageEl)return;
 if(page===activePageId&&targetPageEl.classList.contains("active")){
  if(page==="studio-hub"&&currentEntryStage==="app")preloadStudioHub();
  if(currentEntryStage==="app")syncEntryUrl("app",page);
  if(window.scrollY>40)window.scrollTo({top:0,behavior:"smooth"});
  return;
 }
 const prevEl=activePageId?$("page-"+activePageId):null;
 const prevIdx=PAGE_NAV_ORDER.indexOf(activePageId);
 const nextIdx=PAGE_NAV_ORDER.indexOf(page);
 const dir=prevIdx>=0&&nextIdx>=0&&nextIdx<prevIdx?"back":"fwd";
 const allowMotion=!window.matchMedia("(prefers-reduced-motion: reduce)").matches;
 const shouldAnimate=Boolean(prevEl&&prevEl!==targetPageEl&&allowMotion);
 if(prevEl&&prevEl!==targetPageEl)triggerPageLoadBar(220);
 if(pageEnterTimer){clearTimeout(pageEnterTimer);pageEnterTimer=null;}
 if(pageLeaveTimer){clearTimeout(pageLeaveTimer);pageLeaveTimer=null;}
 document.querySelectorAll(".page.is-leaving").forEach(el=>{
  el.classList.remove("is-leaving","is-leaving-fwd","is-leaving-back");
  el.style.top="";
 });
 document.querySelectorAll(".nav-item").forEach(x=>x.classList.toggle("active",x.dataset.page===page));
 syncMobileNavActive(page);
 if(shouldAnimate){
  const prevTop=-(window.scrollY||0);
  prevEl.classList.remove("active","is-entering-fwd","is-entering-back");
  prevEl.style.top=prevTop?prevTop+"px":"";
  prevEl.classList.add("is-leaving",dir==="back"?"is-leaving-back":"is-leaving-fwd");
  if(window.scrollY>0)window.scrollTo({top:0,behavior:"instant"});
  targetPageEl.classList.remove("is-leaving","is-leaving-fwd","is-leaving-back","is-entering-fwd","is-entering-back");
  targetPageEl.style.top="";
  targetPageEl.classList.add("active");
  void targetPageEl.offsetWidth;
  targetPageEl.classList.add(dir==="back"?"is-entering-back":"is-entering-fwd");
  pageLeaveTimer=setTimeout(()=>{
   prevEl.classList.remove("is-leaving","is-leaving-fwd","is-leaving-back");
   prevEl.style.top="";
  },160);
  pageEnterTimer=setTimeout(()=>{
   targetPageEl.classList.remove("is-entering-fwd","is-entering-back");
  },180);
 }else{
  document.querySelectorAll(".page").forEach(x=>{
   x.classList.remove("active","is-leaving","is-leaving-fwd","is-leaving-back","is-entering-fwd","is-entering-back");
   x.style.top="";
  });
  targetPageEl.classList.add("active");
 }
 window.scrollTo({top:0,behavior:"instant"});
 const mainContentEl=document.querySelector(".main-content");
 if(mainContentEl)mainContentEl.scrollTop=0;
 activePageId=page;
 if(currentEntryStage==="app")syncEntryUrl("app",page);
 if(page==="online-products"){const df=$("online-district-filter");if(df){if(!df.value)df.value="all";loadOnlineProducts(df.value);}}
 if(page==="bkash"||page==="nagad")syncWalletWebhookLink({forceSync:false});
 if(page==="product-photos"&&lastScannedBarcode)showProductPhotoSearch(lastScannedBarcode);
 if(page==="studio-hub"&&currentEntryStage==="app")preloadStudioHub();
/* Studio tools sit directly on the page: the hub reports its content
   height and the frame grows to fit, so there is no inner scrolling
   and no boxed container — the page scrolls naturally. */
/* height listener registered once below */
 if(page==="cloud")loadCloudStorage();
 if(page==="due")ensureFeatureScript("due");
 if(page==="admin")ensureFeatureScript("payment");
 if(page==="ai-agent"){ensureFeatureScript("jarvis");initJarvisView();updateJarvisLiveBar();}
 if(page==="settings")loadAccountSecurity();
 if(page==="admin")loadAdminPanel();
 if(page==="help"&&typeof renderHelpCenter==="function")renderHelpCenter();
}
let lastHubHeight=0;
/* Embedded studio sticky preview: tell the hub frame where it sits
   in the parent viewport on scroll/resize (rAF-throttled) so its
   preview can stay visible while the page scrolls naturally. */
let hubScrollRaf=0;
function sendHubScroll(){
 const f=$("studio-hub-frame");
 if(!f||!f.contentWindow||!f.getAttribute("src"))return;
 try{f.contentWindow.postMessage({type:"sera-parent-scroll",frameTop:f.getBoundingClientRect().top,viewportH:window.innerHeight},window.location.origin);}catch(e){}
}
function queueHubScroll(){
 if(hubScrollRaf)return;
 hubScrollRaf=requestAnimationFrame(()=>{hubScrollRaf=0;sendHubScroll();});
}
window.addEventListener("scroll",queueHubScroll,{passive:true});
window.addEventListener("resize",queueHubScroll);
window.addEventListener("message",function(ev){
 if(ev.origin!==window.location.origin)return;
 const d=ev.data;
 if(!d||d.type!=="sera-studio-hub-height")return;
 const f=$("studio-hub-frame");
 const h=Math.ceil(Number(d.height)||0);
 if(f&&h>200&&Math.abs(h-lastHubHeight)>2){lastHubHeight=h;f.style.height=h+"px";queueHubScroll();}
});
const initialLocInfo=parseBranchAndPageFromLocation();
if(isCustomerMode()){
 setEntryStage("customer");
 loadCustomerPage();
}else{
 showPage(initialLocInfo.page&&$("page-"+initialLocInfo.page)?initialLocInfo.page:"dashboard");
}
setTimeout(()=>{if(!authInitialSettled)return;dismissBootLoader();},350);
// Hard watchdog: splash must never stick on reload (slow auth/cache).
setTimeout(()=>dismissBootLoader(),4000);

function applyGlobalSearch(rawQuery){
 activeGlobalSearchQuery=String(rawQuery||"").trim();
 const q=activeGlobalSearchQuery.toLowerCase();
 if(!q){
  renderDashboardTable(productsData);
  renderProductPages("");
  renderSalesHistory(salesData,"");
  return;
 }
 const filteredProducts=productsData.filter(p=>`${p.name||""} ${p.category||""} ${p.barcode||""}`.toLowerCase().includes(q));
 if(!filteredProducts.length&&tableBody){
  tableBody.innerHTML=`<tr><td colspan="7" class="center">${escapeHtml(t("searchNoMatch").replace("{q}",activeGlobalSearchQuery))} <button type="button" class="small-btn clear-global-search-btn">${escapeHtml(t("clearSearchBtn"))}</button></td></tr>`;
 }else{
  renderDashboardTable(filteredProducts);
 }
 renderProductPages(q);
 renderSalesHistory(salesData,q);
}
$("search-input").addEventListener("input",e=>applyGlobalSearch(e.target.value));
$("search-input").addEventListener("keydown",e=>{
 if(e.key==="Enter"){
  e.preventDefault();
  applyGlobalSearch(e.target.value);
  if(activePageId!=="dashboard"&&activePageId!=="products"&&activePageId!=="electronics"){
   showPage("products");
  }
 }
});

function formatPdfNumber(value){
 const num=Number(value)||0;
 return num.toLocaleString(language==="en"?"en-US":"bn-BD");
}
function formatPdfMoney(value){
 return "৳"+formatPdfNumber(value);
}
function formatPdfDate(value){
 try{
  const date=value?new Date(value):new Date();
  return Number.isNaN(date.getTime())?"":date.toLocaleDateString(language==="en"?"en-US":"bn-BD");
 }catch{return ""}
}
function buildReportPageElement({title,businessName,userLabel,dateLabel,rows,totalSales,totalProfit,showSummary,pageNum,totalPages}){
 const page=document.createElement("div");
 page.style.cssText='width:794px;min-height:1123px;padding:42px 44px;background:#ffffff;color:#000;font-weight:700;font-family:"Noto Sans Bengali","Hind Siliguri","Nirmala UI",system-ui,sans-serif;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;';
 const top=document.createElement("div");
 const header=document.createElement("div");
 header.style.cssText="border-bottom:2px solid #111a2e;padding-bottom:14px;margin-bottom:18px;";
 const h1=document.createElement("h1");
 h1.textContent=title;
 h1.style.cssText="margin:0 0 8px 0;font-size:26px;font-weight:800;color:#000;line-height:1.35;";
 header.appendChild(h1);
 if(pageNum===1){
  const meta=document.createElement("div");
  meta.style.cssText="font-size:16px;color:#111;font-weight:700;line-height:1.7;";
  if(businessName){
   const bLine=document.createElement("div");
   bLine.textContent=`${t("pdfBusiness")}: ${businessName}`;
   meta.appendChild(bLine);
  }
  const uLine=document.createElement("div");
  uLine.textContent=`${t("pdfUser")}: ${userLabel}`;
  const dLine=document.createElement("div");
  dLine.textContent=`${t("pdfDate")}: ${dateLabel}`;
  meta.append(uLine,dLine);
  header.appendChild(meta);
 }
 top.appendChild(header);

 const table=document.createElement("table");
 table.style.cssText="width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;font-size:14px;font-weight:700;color:#000;";
 const colgroup=document.createElement("colgroup");
 [5,24,14,15,14,14,14].forEach(w=>{const col=document.createElement("col");col.style.width=w+"%";colgroup.appendChild(col)});
 table.appendChild(colgroup);
 const thead=document.createElement("thead");
 const headRow=document.createElement("tr");
 headRow.style.cssText="background:#0b3d91;color:#ffffff;font-size:15px;";
 ["#",t("productName"),t("date"),t("pdfPaymentMethod"),t("buyPrice"),t("sellPrice"),t("monthlyProfit")==="মাসিক মোট লাভ"?"লাভ":"Profit"].forEach((label,idx)=>{
  const th=document.createElement("th");
  th.textContent=label;
  th.style.cssText=`padding:11px 6px;border:1.5px solid #0b3d91;font-weight:800;line-height:1.4;overflow-wrap:anywhere;word-break:break-word;text-align:${idx>=4?"right":idx===0?"center":"left"};`;
  headRow.appendChild(th);
 });
 thead.appendChild(headRow);
 table.appendChild(thead);

 const tbody=document.createElement("tbody");
 if(!rows.length){
  const tr=document.createElement("tr");
  const td=document.createElement("td");
  td.colSpan=7;
  td.textContent=t("pdfNoSales");
  td.style.cssText="padding:20px;text-align:center;border:1.5px solid #64748b;color:#000;font-size:16px;font-weight:800;";
  tr.appendChild(td);
  tbody.appendChild(tr);
 }else{
  rows.forEach((row,idx)=>{
   const tr=document.createElement("tr");
   tr.style.background=idx%2===0?"#ffffff":"#e8eef7";
   row.forEach((cell,cIdx)=>{
    const td=document.createElement("td");
    td.textContent=cell;
    td.style.cssText=`padding:10px 6px;border:1.5px solid #64748b;color:#000;font-weight:700;line-height:1.45;overflow-wrap:anywhere;word-break:break-word;text-align:${cIdx>=4?"right":cIdx===0?"center":"left"};`;
    tr.appendChild(td);
   });
   tbody.appendChild(tr);
  });
 }
 table.appendChild(tbody);
 top.appendChild(table);

 if(showSummary){
  const summary=document.createElement("div");
  summary.style.cssText="margin-top:20px;padding:16px;background:#e8eef7;border:1.5px solid #64748b;border-radius:8px;font-size:17px;font-weight:800;line-height:1.8;color:#000;";
  const s1=document.createElement("div");
  s1.textContent=`${t("pdfTotalSales")}: ${formatPdfMoney(totalSales)}`;
  const s2=document.createElement("div");
  s2.textContent=`${t("pdfTotalProfit")}: ${formatPdfMoney(totalProfit)}`;
  summary.append(s1,s2);
  top.appendChild(summary);
 }

 const footer=document.createElement("div");
 footer.style.cssText="margin-top:20px;padding-top:10px;border-top:1.5px solid #64748b;font-size:14px;font-weight:800;color:#111;text-align:right;";
 footer.textContent=`${t("pdfPage")} ${formatPdfNumber(pageNum)} / ${formatPdfNumber(totalPages)}`;
 page.append(top,footer);
 return page;
}
function renderReportPageCanvasFallback({title,businessName,userLabel,dateLabel,rows,totalSales,totalProfit,showSummary,pageNum,totalPages}){
 const canvas=document.createElement("canvas");
 canvas.width=1588;canvas.height=2246;
 const ctx=canvas.getContext("2d");
 ctx.scale(2,2);
 ctx.fillStyle="#ffffff";
 ctx.fillRect(0,0,794,1123);
 const font=' "Noto Sans Bengali","Nirmala UI",system-ui,sans-serif';
 ctx.fillStyle="#000";
 ctx.font="800 26px"+font;
 ctx.fillText(title,44,68);
 let y=96;
 if(pageNum===1){
  ctx.font="700 16px"+font;
  ctx.fillStyle="#111";
  if(businessName){ctx.fillText(`${t("pdfBusiness")}: ${businessName}`,44,y);y+=20;}
  ctx.fillText(`${t("pdfUser")}: ${userLabel}`,44,y);y+=20;
  ctx.fillText(`${t("pdfDate")}: ${dateLabel}`,44,y);y+=18;
 }
 ctx.strokeStyle="#111a2e";ctx.lineWidth=2;
 ctx.beginPath();ctx.moveTo(44,y);ctx.lineTo(750,y);ctx.stroke();
 y+=18;
 const colX=[44,82,256,356,456,554,652,750];
 const headers=["#",t("productName"),t("date"),t("pdfPaymentMethod"),t("buyPrice"),t("sellPrice"),language==="en"?"Profit":"লাভ"];
 ctx.fillStyle="#0b3d91";ctx.fillRect(44,y,706,38);
 ctx.fillStyle="#ffffff";ctx.font="800 15px"+font;
 headers.forEach((h,i)=>ctx.fillText(h,colX[i]+6,y+25,colX[i+1]-colX[i]-12));
 y+=38;
 ctx.font="700 15px"+font;
 if(!rows.length){
  ctx.strokeStyle="#cbd5e1";ctx.lineWidth=1;ctx.strokeRect(44,y,706,40);
  ctx.fillStyle="#000";ctx.font="800 16px"+font;ctx.fillText(t("pdfNoSales"),300,y+25);
  y+=40;
 }else{
  rows.forEach((row,rIdx)=>{
   ctx.fillStyle=rIdx%2===0?"#ffffff":"#e8eef7";
   ctx.fillRect(44,y,706,34);
   ctx.strokeStyle="#64748b";ctx.lineWidth=1.2;ctx.strokeRect(44,y,706,34);
   ctx.fillStyle="#000";
   row.forEach((cell,cIdx)=>ctx.fillText(String(cell),colX[cIdx]+6,y+23,colX[cIdx+1]-colX[cIdx]-12));
   y+=34;
  });
 }
 if(showSummary){
  y+=20;
  ctx.fillStyle="#e8eef7";ctx.fillRect(44,y,706,70);
  ctx.strokeStyle="#64748b";ctx.lineWidth=1.5;ctx.strokeRect(44,y,706,70);
  ctx.fillStyle="#000";ctx.font="800 17px"+font;
  ctx.fillText(`${t("pdfTotalSales")}: ${formatPdfMoney(totalSales)}`,60,y+26);
  ctx.fillText(`${t("pdfTotalProfit")}: ${formatPdfMoney(totalProfit)}`,60,y+48);
 }
 ctx.fillStyle="#111";ctx.font="800 14px"+font;
 ctx.fillText(`${t("pdfPage")} ${formatPdfNumber(pageNum)} / ${formatPdfNumber(totalPages)}`,670,1085);
 return canvas;
}

downloadPdfBtn.addEventListener("click",async()=>{
 if(!requireLogin())return;
 await ensurePdfLibs();
 const {jsPDF}=window.jspdf||{};
 downloadPdfBtn.disabled=true;
 const sandbox=document.createElement("div");
 sandbox.style.cssText="position:fixed;left:-10000px;top:0;z-index:-1;pointer-events:none;";
 document.body.appendChild(sandbox);
 try{
  if(document.fonts?.ready)await document.fonts.ready;
  let totalSales=0,totalProfit=0;
  const rows=salesData.map((s,i)=>{
   totalSales+=+s.sellPrice||0;
   totalProfit+=+s.profit||0;
   return[formatPdfNumber(i+1),s.productName||"",formatPdfDate(s.date),paymentMethodLabel(s.paymentMethod||"cash"),formatPdfMoney(s.buyPrice),formatPdfMoney(s.sellPrice),formatPdfMoney(s.profit)];
  });
  const firstPageSize=18,otherPageSize=22,chunks=[];
  if(!rows.length)chunks.push([]);
  else{
   chunks.push(rows.slice(0,firstPageSize));
   for(let idx=firstPageSize;idx<rows.length;idx+=otherPageSize)chunks.push(rows.slice(idx,idx+otherPageSize));
  }
  const pdf=jsPDF?new jsPDF({orientation:"portrait",unit:"mm",format:"a4"}):null;
  const fallbackCanvases=[];
  const title=t("pdfTitle");
  const businessName=$("business-name")?.value.trim()||"";
  const userLabel=currentUser.displayName||currentUser.email||"";
  const dateLabel=formatPdfDate(new Date());
  for(let i=0;i<chunks.length;i++){
   const options={title,businessName,userLabel,dateLabel,rows:chunks[i],totalSales,totalProfit,showSummary:i===chunks.length-1,pageNum:i+1,totalPages:chunks.length};
   let canvas;
   if(typeof window.html2canvas==="function"){
    const pageEl=buildReportPageElement(options);
    sandbox.replaceChildren(pageEl);
    canvas=await window.html2canvas(pageEl,{scale:3,backgroundColor:"#ffffff",useCORS:true,logging:false,width:794,windowWidth:794});
   }else{
    canvas=renderReportPageCanvasFallback(options);
   }
   if(!pdf){fallbackCanvases.push(canvas);continue}
   if(i>0)pdf.addPage();
   addCanvasFitToPage(pdf,canvas,210,297);
  }
  const now=new Date(),month=now.getMonth()+1,year=now.getFullYear();
  const filename=language==="bn"
   ?`মাসিক_রিপোর্ট_${formatPdfNumber(month)}_${formatPdfNumber(year)}.pdf`
   :`Monthly_Report_${month}_${year}.pdf`;
  if(pdf)pdf.save(filename);
  else downloadBlobFile(canvasPagesToPdfBlob(fallbackCanvases),"application/pdf",filename);
 }catch(err){
  alert(t("pdfError")+(err?.message||err));
 }finally{
  sandbox.remove();
  downloadPdfBtn.disabled=false;
 }
});

// Cloud Storage system (with automatic Firebase Storage & IndexedDB fallback)
let cloudFallbackActive=false;
const CLOUD_IDB_NAME="sera-cloud-idb";
const CLOUD_IDB_VERSION=1;
const CLOUD_QUOTA_BYTES=10*1024*1024*1024;
const CLOUD_MAX_FILE_BYTES=50*1024*1024;

function openCloudIdb(){
 return new Promise((resolve,reject)=>{
  if(typeof indexedDB==="undefined")return reject(new Error("IndexedDB unavailable"));
  const req=indexedDB.open(CLOUD_IDB_NAME,CLOUD_IDB_VERSION);
  req.onupgradeneeded=e=>{
   const idb=e.target.result;
   if(!idb.objectStoreNames.contains("folders"))idb.createObjectStore("folders",{keyPath:"id"});
   if(!idb.objectStoreNames.contains("files"))idb.createObjectStore("files",{keyPath:"id"});
   if(!idb.objectStoreNames.contains("blobs"))idb.createObjectStore("blobs",{keyPath:"id"});
  };
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error||new Error("Could not open browser storage"));
 });
}
async function cloudIdbAll(storeName){
 const idb=await openCloudIdb();
 return new Promise((resolve,reject)=>{
  const tx=idb.transaction(storeName,"readonly");
  const req=tx.objectStore(storeName).getAll();
  req.onsuccess=()=>resolve(Array.isArray(req.result)?req.result:[]);
  req.onerror=()=>reject(req.error);
 });
}
async function cloudIdbGet(storeName,key){
 const idb=await openCloudIdb();
 return new Promise((resolve,reject)=>{
  const tx=idb.transaction(storeName,"readonly");
  const req=tx.objectStore(storeName).get(key);
  req.onsuccess=()=>resolve(req.result||null);
  req.onerror=()=>reject(req.error);
 });
}
async function cloudIdbPut(storeName,val){
 const idb=await openCloudIdb();
 return new Promise((resolve,reject)=>{
  const tx=idb.transaction(storeName,"readwrite");
  tx.objectStore(storeName).put(val);
  tx.oncomplete=()=>resolve();
  tx.onerror=()=>reject(tx.error);
 });
}
async function cloudIdbDelete(storeName,key){
 const idb=await openCloudIdb();
 return new Promise((resolve,reject)=>{
  const tx=idb.transaction(storeName,"readwrite");
  tx.objectStore(storeName).delete(key);
  tx.oncomplete=()=>resolve();
  tx.onerror=()=>reject(tx.error);
 });
}
async function cloudIdbPutBlob(id,blob){return cloudIdbPut("blobs",{id,blob})}
async function cloudIdbGetBlob(id){const rec=await cloudIdbGet("blobs",id);return rec?rec.blob:null}
async function cloudIdbDeleteBlob(id){return cloudIdbDelete("blobs",id)}

function activeCloudOwnerUid(){return currentUser?.uid||workspaceUser?.uid||"local-workspace"}
function cloudUuid(){return(window.crypto?.randomUUID)?window.crypto.randomUUID():("id_"+Date.now().toString(36)+"_"+Math.random().toString(36).slice(2,9))}

async function tryUploadCloudToFirebaseStorage(id,file,ownerUid){
 if(!(await ensureFirebaseStorage()))return null;
 if(!currentUser||typeof currentUser.getIdToken!=="function"||isWorkspaceMode())return null;
 const safeName=String(file.name||"file").replace(/[^\w.-]/g,"_").slice(0,120);
 const storagePath=`cloudDrive/${ownerUid}/${id}_${safeName}`;
 const fileRef=ref(storage,storagePath);
 try{
  const task=uploadBytesResumable(fileRef,file,{contentType:file.type||"application/octet-stream"});
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{try{task.cancel()}catch{};reject(new Error("Firebase Storage timeout"))},12000);
   task.on("state_changed",null,err=>{clearTimeout(timer);reject(err)},()=>{clearTimeout(timer);resolve()});
  });
  const fileUrl=await getDownloadURL(task.snapshot.ref);
  return{storagePath,fileUrl};
 }catch{
  return null;
 }
}

async function cloudFallbackRequest(path,opts={}){
 const method=(opts.method||"GET").toUpperCase();
 const ownerUid=activeCloudOwnerUid();
 if(path==="me"&&method==="GET"){
  const files=(await cloudIdbAll("files")).filter(f=>f.owner_uid===ownerUid);
  const usedBytes=files.reduce((sum,f)=>sum+(Number(f.size)||0),0);
  const hasFb=Boolean(storage&&currentUser&&typeof currentUser.getIdToken==="function"&&!isWorkspaceMode());
  return{
   user:{
    email:currentUser?.email||workspaceUser?.email||"",
    name:hasFb?(currentUser?.displayName||currentUser?.email||"Firebase / Browser Drive"):(workspaceUser?.displayName||""),
    admin:false,
    localMode:!hasFb
   },
   usedBytes,
   quotaBytes:CLOUD_QUOTA_BYTES
  };
 }
 if(path.startsWith("files")&&method==="GET"){
  const qs=path.includes("?")?path.slice(path.indexOf("?")):"";
  const parent=new URLSearchParams(qs).get("parent")||"";
  const allFiles=(await cloudIdbAll("files")).filter(f=>f.owner_uid===ownerUid&&(f.parent_id||"")===parent).sort((a,b)=>(b.created_at||0)-(a.created_at||0));
  const allFolders=(await cloudIdbAll("folders")).filter(f=>f.owner_uid===ownerUid&&(f.parent_id||"")===parent).sort((a,b)=>String(a.name||"").localeCompare(String(b.name||"")));
  return{files:allFiles,folders:allFolders};
 }
 if(path==="folders"&&method==="POST"){
  let body={};
  try{body=typeof opts.body==="string"?JSON.parse(opts.body):(opts.body||{})}catch{}
  const name=String(body.name||"").replace(/[\\/\0-\x1f\x7f]/g,"_").trim().slice(0,180);
  const parent=body.parentId||null;
  if(!name||name==="file")throw new Error("Folder name required.");
  const id=cloudUuid();
  await cloudIdbPut("folders",{id,owner_uid:ownerUid,name,parent_id:parent,created_at:Date.now()});
  return{id,name};
 }
 if(path.startsWith("folders/")&&method==="DELETE"){
  const rootId=path.slice(8);
  const allFolders=(await cloudIdbAll("folders")).filter(f=>f.owner_uid===ownerUid);
  const toDelete=new Set([rootId]);
  let changed=true;
  while(changed){
   changed=false;
   for(const f of allFolders){
    if(f.parent_id&&toDelete.has(f.parent_id)&&!toDelete.has(f.id)){toDelete.add(f.id);changed=true}
   }
  }
  const allFiles=(await cloudIdbAll("files")).filter(f=>f.owner_uid===ownerUid);
  for(const file of allFiles){
   if(file.parent_id&&toDelete.has(file.parent_id)){
    if(file.storageKind==="firebase"&&file.storagePath&&(await ensureFirebaseStorage())){try{await deleteObject(ref(storage,file.storagePath))}catch{}}
    await cloudIdbDeleteBlob(file.id).catch(()=>{});
    await cloudIdbDelete("files",file.id);
   }
  }
  for(const folderId of toDelete){await cloudIdbDelete("folders",folderId)}
  return{ok:true};
 }
 if(path.startsWith("upload")&&method==="POST"){
  const qs=path.includes("?")?path.slice(path.indexOf("?")):"";
  const sp=new URLSearchParams(qs);
  const rawName=sp.get("name")||opts.body?.name||"file";
  const name=String(rawName).replace(/[\\/\0-\x1f\x7f]/g,"_").slice(0,180);
  const parent=sp.get("parent")||null;
  const file=opts.body;
  const size=Number(file?.size)||0;
  if(!size||size>CLOUD_MAX_FILE_BYTES)throw new Error("File must be between 1 byte and 50 MB.");
  const mime=String(file?.type||opts.headers?.["content-type"]||"application/octet-stream").slice(0,120);
  const existingFiles=(await cloudIdbAll("files")).filter(f=>f.owner_uid===ownerUid);
  const usedBytes=existingFiles.reduce((sum,f)=>sum+(Number(f.size)||0),0);
  if(usedBytes+size>CLOUD_QUOTA_BYTES)throw new Error("The shared 10 GB storage quota is full.");
  const id=cloudUuid();
  const fbUploaded=await tryUploadCloudToFirebaseStorage(id,file,ownerUid);
  await cloudIdbPutBlob(id,file);
  const meta={
   id,
   owner_uid:ownerUid,
   name,
   mime_type:mime,
   size,
   parent_id:parent,
   created_at:Date.now(),
   storageKind:fbUploaded?"firebase":"idb",
   storagePath:fbUploaded?fbUploaded.storagePath:"",
   fileUrl:fbUploaded?fbUploaded.fileUrl:""
  };
  await cloudIdbPut("files",meta);
  return{id,name,size};
 }
 if((path.startsWith("delete/")||path.startsWith("files/"))&&method==="DELETE"){
  const id=path.startsWith("delete/")?path.slice(7):path.slice(6);
  const rec=await cloudIdbGet("files",id);
  if(rec&&rec.owner_uid===ownerUid){
   if(rec.storageKind==="firebase"&&rec.storagePath&&(await ensureFirebaseStorage())){try{await deleteObject(ref(storage,rec.storagePath))}catch{}}
   await cloudIdbDeleteBlob(id).catch(()=>{});
   await cloudIdbDelete("files",id);
  }
  return{ok:true};
 }
 if(path.startsWith("share/")&&method==="POST"){
  const id=path.slice(6);
  const rec=await cloudIdbGet("files",id);
  if(rec&&rec.fileUrl)return{url:rec.fileUrl};
  throw new Error(language==="en"?"Share links require server storage. You can Preview or Download this file directly.":"শেয়ার লিংকের জন্য সার্ভার স্টোরেজ প্রয়োজন। আপনি সরাসরি Preview বা Download করতে পারবেন।");
 }
 throw new Error("Unsupported cloud storage operation");
}

function formatCloudBytes(n){
 if(n<1024)return n+" B";
 if(n<1048576)return(n/1024).toFixed(1)+" KB";
 if(n<1073741824)return(n/1048576).toFixed(1)+" MB";
 return(n/1073741824).toFixed(2)+" GB";
}
function setCloudStatus(message){
 const el=$("cloud-status");
 if(!el)return;
 el.hidden=!message;
 el.textContent=message||"";
}
async function cloudHeaders(extra={}){
 if(!currentUser?.getIdToken&&isWorkspaceMode()&&workspaceSessionToken&&workspaceAccessExpiresAt>0&&workspaceAccessExpiresAt-Date.now()<60000){
  await refreshWorkspaceAccessToken();
 }
 const headers={"x-requested-with":"fetch",...extra};
 if(currentUser&&typeof currentUser.getIdToken==="function"){
  headers.authorization="Bearer "+await currentUser.getIdToken();
 }else if(workspaceSessionToken){
  headers.authorization="Bearer "+workspaceSessionToken;
 }
 return headers;
}
async function cloudApi(path,opts={}){
 if(cloudFallbackActive||staticHostMode){
  return await cloudFallbackRequest(path,opts);
 }
 try{
  let headers=await cloudHeaders(opts.headers||{});
  let res=await fetch("/api/cloud/"+path,{...opts,credentials:"same-origin",headers});
  if(res.status===401&&!staticHostMode&&isWorkspaceMode()){
   const refreshed=await refreshWorkspaceAccessToken();
   if(refreshed){
    headers=await cloudHeaders(opts.headers||{});
    res=await fetch("/api/cloud/"+path,{...opts,credentials:"same-origin",headers});
   }
  }
  const ct=res.headers.get("content-type")||"";
  const data=ct.includes("application/json")?await res.json().catch(()=>({})):{};
  if(res.status===402&&data.subscriptionRequired&&data.subscription){applySubscriptionState(data.subscription,true);throw new Error(data.error||"Subscription required")}
  if(res.ok&&ct.includes("application/json")){
   cloudFallbackActive=false;
   return data;
  }
  if([404,405,501,503].includes(res.status)||data?.storageFallback||!ct.includes("application/json")||(res.status===401&&(!currentUser?.getIdToken||isWorkspaceMode()))){
   cloudFallbackActive=true;
   return await cloudFallbackRequest(path,opts);
  }
  throw new Error(data.error||"Request failed");
 }catch(err){
  if(err?.message==="Failed to fetch"||err?.name==="TypeError"){
   cloudFallbackActive=true;
   return await cloudFallbackRequest(path,opts);
  }
  throw err;
 }
}
function cloudFileIcon(mime){
 if(!mime)return"fa-regular fa-file";
 if(mime.startsWith("image/"))return"fa-regular fa-image";
 if(mime.startsWith("video/"))return"fa-solid fa-film";
 if(mime.startsWith("audio/"))return"fa-solid fa-music";
 if(mime==="application/pdf")return"fa-regular fa-file-pdf";
 if(mime.startsWith("text/")||mime.includes("json")||mime.includes("word"))return"fa-regular fa-file-lines";
 return"fa-regular fa-file";
}
function renderCloudBreadcrumbs(){
 const nav=$("cloud-breadcrumb");
 if(!nav)return;
 nav.replaceChildren();
 const rootBtn=document.createElement("button");
 rootBtn.type="button";
 rootBtn.className="cloud-crumb-btn";
 rootBtn.textContent=t("cloudHome");
 rootBtn.onclick=()=>{cloudParentId="";cloudTrail=[];loadCloudStorage()};
 nav.appendChild(rootBtn);
 cloudTrail.forEach((crumb,idx)=>{
  const sep=document.createElement("span");
  sep.textContent="/";
  const b=document.createElement("button");
  b.type="button";
  b.className="cloud-crumb-btn";
  b.textContent=crumb.name;
  b.onclick=()=>{cloudParentId=crumb.id;cloudTrail=cloudTrail.slice(0,idx+1);loadCloudStorage()};
  nav.append(sep,b);
 });
}
function renderCloudItems(){
 const grid=$("cloud-items");
 if(!grid)return;
 grid.replaceChildren();
 const trashBanner=$("cloud-trash-banner"),trashBtn=$("cloud-trash-toggle-btn");
 if(trashBanner)trashBanner.hidden=!cloudTrashMode;
 if(trashBtn)trashBtn.classList.toggle("is-active",cloudTrashMode);
 const q=($("cloud-search-input")?.value||"").trim().toLowerCase();
 if(cloudTrashMode){
  const trashed=(cloudCache.files||[]).filter(f=>!q||f.name.toLowerCase().includes(q));
  if(!trashed.length){
   const empty=document.createElement("p");
   empty.className="center";
   empty.style.gridColumn="1 / -1";
   empty.textContent=t("cloudTrashEmpty");
   grid.appendChild(empty);
   return;
  }
  trashed.forEach(file=>{
   const card=document.createElement("article");
   card.className="cloud-item";
   const top=document.createElement("div");
   top.className="cloud-item-top";
   const iconWrap=document.createElement("div");
   iconWrap.className="cloud-item-icon";
   const icon=document.createElement("i");
   icon.className=cloudFileIcon(file.mime_type);
   iconWrap.appendChild(icon);
   const meta=document.createElement("div");
   meta.className="cloud-item-meta";
   const name=document.createElement("div");
   name.className="cloud-item-name";
   name.textContent=file.name;
   const sub=document.createElement("div");
   sub.className="cloud-item-sub";
   sub.textContent=`${formatCloudBytes(file.size)} · ${formatDate(file.deletedAt||file.created_at)}`;
   meta.append(name,sub);
   top.append(iconWrap,meta);

   const actions=document.createElement("div");
   actions.className="cloud-item-actions";
   const rBtn=document.createElement("button");
   rBtn.type="button";rBtn.className="small-btn success";rBtn.textContent=t("cloudRestoreBtn");
   rBtn.onclick=async()=>{
    try{await cloudApi("restore/"+file.id,{method:"POST"});setCloudStatus(t("cloudRestoredDone"));await loadCloudStorage()}
    catch(err){setCloudStatus(err.message)}
   };
   const pBtn=document.createElement("button");
   pBtn.type="button";pBtn.className="small-btn danger";pBtn.textContent=t("cloudPurgeBtn");
   pBtn.onclick=async()=>{
    if(!(await showConfirmDialog(`${file.name} — ${t("cloudPurgeConfirm")}`,{danger:true})))return;
    try{await cloudApi("purge/"+file.id,{method:"DELETE"});await loadCloudStorage()}
    catch(err){setCloudStatus(err.message)}
   };
   actions.append(rBtn,pBtn);
   card.append(top,actions);
   grid.appendChild(card);
  });
  return;
 }
 const folders=(cloudCache.folders||[]).filter(f=>!q||f.name.toLowerCase().includes(q));
 const files=(cloudCache.files||[]).filter(f=>!q||f.name.toLowerCase().includes(q));
 if(!folders.length&&!files.length){
  const empty=document.createElement("p");
  empty.className="center";
  empty.style.gridColumn="1 / -1";
  empty.textContent=t("cloudEmptyFolder");
  grid.appendChild(empty);
  return;
 }
 folders.forEach(folder=>{
  const card=document.createElement("article");
  card.className="cloud-item cloud-item-folder";
  const top=document.createElement("div");
  top.className="cloud-item-top";
  top.innerHTML='<div class="cloud-item-icon"><i class="fa-solid fa-folder"></i></div>';
  const meta=document.createElement("div");
  meta.className="cloud-item-meta";
  const name=document.createElement("div");
  name.className="cloud-item-name";
  name.textContent=folder.name;
  const sub=document.createElement("div");
  sub.className="cloud-item-sub";
  sub.textContent=t("cloudFolder");
  meta.append(name,sub);
  top.appendChild(meta);

  const actions=document.createElement("div");
  actions.className="cloud-item-actions";
  const openBtn=document.createElement("button");
  openBtn.type="button";
  openBtn.className="small-btn stock-btn";
  openBtn.textContent=t("cloudOpen");
  openBtn.onclick=e=>{e.stopPropagation();cloudParentId=folder.id;cloudTrail.push({id:folder.id,name:folder.name});loadCloudStorage()};
  const delBtn=document.createElement("button");
  delBtn.type="button";
  delBtn.className="small-btn danger";
  delBtn.textContent=t("delete");
  delBtn.onclick=async e=>{
   e.stopPropagation();
   if(!(await showConfirmDialog(`${folder.name} — ${t("cloudDeleteConfirm")}`,{danger:true})))return;
   try{await cloudApi("folders/"+folder.id,{method:"DELETE"});await loadCloudStorage()}
   catch(err){setCloudStatus(err.message)}
  };
  actions.append(openBtn,delBtn);
  card.append(top,actions);
  card.onclick=()=>{cloudParentId=folder.id;cloudTrail.push({id:folder.id,name:folder.name});loadCloudStorage()};
  grid.appendChild(card);
 });
 files.forEach(file=>{
  const card=document.createElement("article");
  card.className="cloud-item";
  const top=document.createElement("div");
  top.className="cloud-item-top";
  const iconWrap=document.createElement("div");
  iconWrap.className="cloud-item-icon";
  const icon=document.createElement("i");
  icon.className=cloudFileIcon(file.mime_type);
  iconWrap.appendChild(icon);
  const meta=document.createElement("div");
  meta.className="cloud-item-meta";
  const name=document.createElement("div");
  name.className="cloud-item-name";
  name.textContent=file.name;
  const sub=document.createElement("div");
  sub.className="cloud-item-sub";
  sub.textContent=`${formatCloudBytes(file.size)} · ${formatDate(file.created_at)}${file.encryptedAtRest?" · 🔒 AES-256":""}`;
  meta.append(name,sub);
  top.append(iconWrap,meta);

  const actions=document.createElement("div");
  actions.className="cloud-item-actions";
  const pBtn=document.createElement("button");
  pBtn.type="button";pBtn.className="small-btn stock-btn";pBtn.textContent=t("cloudPreview");
  pBtn.onclick=()=>previewCloudFile(file);
  const dBtn=document.createElement("button");
  dBtn.type="button";dBtn.className="small-btn success";dBtn.textContent=t("cloudDownload");
  dBtn.onclick=()=>downloadCloudFile(file);
  const sBtn=document.createElement("button");
  sBtn.type="button";sBtn.className="small-btn barcode-btn";sBtn.textContent=t("cloudShare");
  sBtn.onclick=()=>shareCloudFile(file);
  const delBtn=document.createElement("button");
  delBtn.type="button";delBtn.className="small-btn danger";delBtn.textContent=t("delete");
  delBtn.onclick=()=>deleteCloudFile(file);
  actions.append(pBtn,dBtn,sBtn,delBtn);
  card.append(top,actions);
  grid.appendChild(card);
 });
}
async function loadCloudStorage(){
 if(!$("page-cloud"))return;
 renderCloudBreadcrumbs();
 if(!cloudCache.length&&$("cloud-items"))renderSkeletonCards($("cloud-items"),4,false);
 triggerPageLoadBar(540);
 try{
  const me=await cloudApi("me");
  $("cloud-owner").textContent=me.user.localMode?t("cloudLocalWorkspace"):(me.user.name||me.user.email||"My Drive");
  $("cloud-usage").textContent=`${formatCloudBytes(me.usedBytes)} / 10 GB`;
  $("cloud-used-bar").style.width=Math.min(100,(me.usedBytes/me.quotaBytes)*100)+"%";
  if(cloudTrashMode){
   const trashRes=await cloudApi("trash");
   cloudCache={files:trashRes.files||[],folders:[]};
  }else{
   cloudCache=await cloudApi("files?parent="+encodeURIComponent(cloudParentId));
  }
  renderCloudItems();
 }catch(err){
  setCloudStatus(err.message);
 }
}
async function uploadCloudFiles(fileList){
 const files=[...(fileList||[])];
 if(!files.length){setCloudStatus(t("cloudSelectFile"));return}
 try{
  for(const f of files){
   if(f.size>50*1024*1024){setCloudStatus(`${f.name}: ${t("cloudMaxSize")}`);continue}
   setCloudStatus(t("cloudUploading")+f.name);
   await cloudApi(`upload?name=${encodeURIComponent(f.name)}&parent=${encodeURIComponent(cloudParentId)}&size=${f.size}`,{
    method:"POST",
    headers:{"content-type":f.type||"application/octet-stream"},
    body:f
   });
  }
  if($("cloud-file-input"))$("cloud-file-input").value="";
  setCloudStatus(t("cloudUploadDone"));
  cloudTrashMode=false;
  await loadCloudStorage();
 }catch(err){
  setCloudStatus(err.message);
 }
}
async function readCloudFileBlob(file,mode="preview"){
 if(cloudFallbackActive||staticHostMode||file.storageKind==="idb"||file.storageKind==="firebase"){
  const localBlob=await cloudIdbGetBlob(file.id).catch(()=>null);
  if(localBlob)return localBlob;
  if(file.fileUrl){
   const res=await fetch(file.fileUrl);
   if(res.ok)return await res.blob();
  }
  throw new Error("File not found");
 }
 const res=await fetch(`/api/cloud/${mode}/${file.id}`,{headers:await cloudHeaders()});
 if(!res.ok){
  const localBlob=await cloudIdbGetBlob(file.id).catch(()=>null);
  if(localBlob)return localBlob;
  throw new Error(mode==="download"?"Download failed":"Preview failed");
 }
 return await res.blob();
}
async function previewCloudFile(file){
 try{
  const blob=await readCloudFileBlob(file,"preview");
  if(cloudPreviewObjectUrl){URL.revokeObjectURL(cloudPreviewObjectUrl);cloudPreviewObjectUrl=null}
  const url=URL.createObjectURL(blob);
  cloudPreviewObjectUrl=url;
  $("cloud-preview-name").textContent=file.name;
  const body=$("cloud-preview-body");
  body.replaceChildren();
  const mime=file.mime_type||"";
  if(mime.startsWith("image/")){
   const img=document.createElement("img");img.src=url;img.alt=file.name;body.appendChild(img);
  }else if(mime.startsWith("video/")){
   const video=document.createElement("video");video.src=url;video.controls=true;body.appendChild(video);
  }else if(mime.startsWith("audio/")){
   const audio=document.createElement("audio");audio.src=url;audio.controls=true;body.appendChild(audio);
  }else if(mime==="application/pdf"){
   const frame=document.createElement("iframe");frame.src=url;frame.title=file.name;body.appendChild(frame);
  }else if(mime.startsWith("text/")||mime.includes("json")||mime.includes("csv")){
   const pre=document.createElement("pre");pre.textContent=(await blob.text()).slice(0,50000);body.appendChild(pre);
  }else{
   const p=document.createElement("p");p.className="hint";p.textContent=t("cloudNoPreview");body.appendChild(p);
  }
  $("cloud-preview-modal").style.display="flex";
 }catch(err){
  setCloudStatus(err.message);
 }
}
async function downloadCloudFile(file){
 try{
  const blob=await readCloudFileBlob(file,"download");
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a");a.href=url;a.download=file.name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
 }catch(err){
  setCloudStatus(err.message);
 }
}
async function shareCloudFile(file){
 try{
  const data=await cloudApi("share/"+file.id,{method:"POST"});
  if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(data.url).catch(()=>{})}
  setCloudStatus(t("cloudShareCopied")+data.url);
 }catch(err){
  setCloudStatus(err.message);
 }
}
async function deleteCloudFile(file){
 if(!(await showConfirmDialog(`${file.name} — ${t("cloudDeleteConfirm")}`,{danger:true})))return;
 try{await cloudApi("delete/"+file.id,{method:"DELETE"});await loadCloudStorage()}
 catch(err){setCloudStatus(err.message)}
}
function closeCloudPreview(){
 const m=$("cloud-preview-modal");
 if(m)m.style.display="none";
 if($("cloud-preview-body"))$("cloud-preview-body").replaceChildren();
 if(cloudPreviewObjectUrl){URL.revokeObjectURL(cloudPreviewObjectUrl);cloudPreviewObjectUrl=null}
}
$("cloud-upload-btn")?.addEventListener("click",()=>uploadCloudFiles($("cloud-file-input")?.files));
$("cloud-folder-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 const input=$("cloud-folder-name"),name=input?.value.trim();
 if(!name)return;
 try{
  await cloudApi("folders",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name,parentId:cloudParentId})});
  input.value="";
  cloudTrashMode=false;
  await loadCloudStorage();
 }catch(err){setCloudStatus(err.message)}
});
$("cloud-home-btn")?.addEventListener("click",()=>{cloudTrashMode=false;cloudParentId="";cloudTrail=[];loadCloudStorage()});
$("cloud-trash-toggle-btn")?.addEventListener("click",()=>{cloudTrashMode=!cloudTrashMode;setCloudStatus("");loadCloudStorage()});
$("cloud-refresh-btn")?.addEventListener("click",()=>{setCloudStatus("");loadCloudStorage()});
$("cloud-search-input")?.addEventListener("input",renderCloudItems);
$("cloud-close-preview")?.addEventListener("click",closeCloudPreview);
window.addEventListener("click",e=>{if(e.target===$("cloud-preview-modal"))closeCloudPreview()});
function openPhotoLightbox(src,title="",meta=""){
 const modalEl=$("photo-lightbox-modal"),imgEl=$("photo-lightbox-img"),titleEl=$("photo-lightbox-title"),metaEl=$("photo-lightbox-meta"),stage=$("photo-lightbox-stage");
 const safeSrc=sanitizeImageUrl(src);
 if(!modalEl||!imgEl||!safeSrc)return;
 imgEl.src=safeSrc;
 imgEl.alt=title||t("image");
 if(titleEl)titleEl.textContent=title||t("image");
 if(metaEl){metaEl.textContent=meta||"";metaEl.hidden=!meta;}
 if(stage)stage.classList.remove("is-zoomed");
 modalEl.style.display="flex";
}
function closePhotoLightbox(){
 const modalEl=$("photo-lightbox-modal"),imgEl=$("photo-lightbox-img"),stage=$("photo-lightbox-stage");
 if(modalEl)modalEl.style.display="none";
 if(imgEl)imgEl.removeAttribute("src");
 if(stage)stage.classList.remove("is-zoomed");
}
$("photo-lightbox-close")?.addEventListener("click",closePhotoLightbox);
$("photo-lightbox-modal")?.addEventListener("click",e=>{if(e.target===$("photo-lightbox-modal"))closePhotoLightbox()});
$("photo-lightbox-img")?.addEventListener("click",()=>{$("photo-lightbox-stage")?.classList.toggle("is-zoomed")});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&$("photo-lightbox-modal")?.style.display==="flex")closePhotoLightbox()});
document.addEventListener("click",e=>{
 const img=e.target.closest("img.product-img, img.online-product-image, img.barcode-product-image, img.product-img-preview-thumb");
 if(!img||img.hidden)return;
 const src=img.getAttribute("src")||img.currentSrc||"";
 if(!src)return;
 const title=img.dataset.photoTitle||img.alt||$("p-name")?.value?.trim()||t("image");
 const meta=img.dataset.photoMeta||"";
 openPhotoLightbox(src,title,meta);
});
const cloudDropzone=$("cloud-dropzone");
if(cloudDropzone){
 ["dragenter","dragover"].forEach(evt=>cloudDropzone.addEventListener(evt,e=>{e.preventDefault();cloudDropzone.classList.add("drag-over")}));
 ["dragleave","drop"].forEach(evt=>cloudDropzone.addEventListener(evt,e=>{e.preventDefault();cloudDropzone.classList.remove("drag-over")}));
 cloudDropzone.addEventListener("drop",e=>{if(e.dataTransfer?.files?.length)uploadCloudFiles(e.dataTransfer.files)});
}

function resolveDistrictValue(input){
 const raw=String(input||"").trim().toLowerCase();
 if(!raw)return "all";
 if(["all","সব","সকল","সকল জেলা","সব জেলা","all districts","everyone","সবাই"].includes(raw))return "all";
 const match=fullBangladeshDistricts.find(d=>d.value===raw||d.bn.toLowerCase()===raw||d.en.toLowerCase()===raw);
 return match?match.value:"all";
}
function findProductByNameOrBarcode(queryText){
 const raw=String(queryText||"").trim().toLowerCase();
 if(!raw)return null;
 const normCode=normalizeBarcode(queryText);
 return productsData.find(p=>normalizeBarcode(p.barcode)===normCode||String(p.name||"").toLowerCase()===raw)
  ||productsData.find(p=>String(p.name||"").toLowerCase().includes(raw));
}
function appendActionResultsBox(container,actionResults){
 if(!Array.isArray(actionResults)||!actionResults.length)return;
 const box=document.createElement("div");
 box.className="agent-actions-box";
 actionResults.forEach(res=>{
  const row=document.createElement("div");
  row.className=`agent-action-row ${res.ok?"is-ok":"is-fail"}`;
  const icon=document.createElement("i");
  icon.className=res.ok?"fa-solid fa-circle-check":"fa-solid fa-circle-exclamation";
  const label=document.createElement("span");
  label.textContent=res.text;
  row.append(icon,label);
  box.appendChild(row);
  if(res.actionUrl||res.copyText||res.shareText||res.downloadContent){
   const extras=document.createElement("div");
   extras.className="agent-action-extras";
   if(res.actionUrl&&/^(?:https?:\/\/|mailto:|tel:)/i.test(res.actionUrl)){
    const link=document.createElement("a");
    link.className="agent-action-link";
    link.href=res.actionUrl;
    link.target="_blank";
    link.rel="noopener noreferrer";
    const li=document.createElement("i");
    li.className="fa-solid fa-arrow-up-right-from-square";
    link.append(li,document.createTextNode(res.actionLabel||(language==="en"?"Open Link":"লিংক খুলুন")));
    extras.appendChild(link);
   }
   if(res.copyText){
    const cBtn=document.createElement("button");
    cBtn.type="button";
    cBtn.className="agent-action-mini-btn";
    cBtn.textContent=t("jarvisCopy");
    cBtn.addEventListener("click",async()=>{
     await navigator.clipboard?.writeText(res.copyText).catch(()=>{});
     cBtn.textContent=t("jarvisCopied");
     setTimeout(()=>{cBtn.textContent=t("jarvisCopy")},1400);
    });
    extras.appendChild(cBtn);
   }
   if(res.shareText&&typeof navigator.share==="function"){
    const sBtn=document.createElement("button");
    sBtn.type="button";
    sBtn.className="agent-action-mini-btn";
    sBtn.textContent=language==="en"?"Share":"শেয়ার";
    sBtn.addEventListener("click",()=>{
     navigator.share({title:res.title||"JARVIS",text:res.shareText}).catch(()=>{});
    });
    extras.appendChild(sBtn);
   }
   if(res.downloadContent){
    const dBtn=document.createElement("button");
    dBtn.type="button";
    dBtn.className="agent-action-mini-btn";
    dBtn.textContent=language==="en"?"Download":"ডাউনলোড";
    dBtn.addEventListener("click",()=>{
     const blob=new Blob([res.downloadContent],{type:"text/plain;charset=utf-8"});
     const a=document.createElement("a");
     a.href=URL.createObjectURL(blob);
     a.download=res.downloadName||"jarvis-note.txt";
     a.click();
     setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    });
    extras.appendChild(dBtn);
   }
   if(extras.childNodes.length)box.appendChild(extras);
  }
 });
 container.appendChild(box);
}
function compressImageDataUrlToJpeg(srcUrl,maxDim=360,quality=0.82){
 return new Promise(resolve=>{
  if(!srcUrl){resolve("");return}
  const img=new Image();
  if(/^https?:\/\//i.test(srcUrl))img.crossOrigin="anonymous";
  const timer=setTimeout(()=>resolve(""),4500);
  img.onload=()=>{
   clearTimeout(timer);
   try{
    const w=img.naturalWidth||img.width||0,h=img.naturalHeight||img.height||0;
    if(!w||!h){resolve("");return}
    const scale=Math.min(1,maxDim/Math.max(w,h));
    const cw=Math.max(1,Math.round(w*scale)),ch=Math.max(1,Math.round(h*scale));
    const canvas=document.createElement("canvas");
    canvas.width=cw;canvas.height=ch;
    const c=canvas.getContext("2d");
    if(!c){resolve("");return}
    c.fillStyle="#ffffff";
    c.fillRect(0,0,cw,ch);
    c.drawImage(img,0,0,cw,ch);
    resolve(canvas.toDataURL("image/jpeg",quality));
   }catch{resolve("")}
  };
  img.onerror=()=>{clearTimeout(timer);resolve("")};
  img.src=srcUrl;
 });
}
async function fetchAndCompressOnlineProductPhoto(query,barcode=""){
 const q=String(query||"").trim();
 const code=normalizeBarcode(barcode||"");
 if(!q&&!code)return "";
 const params=new URLSearchParams();
 if(q)params.set("q",q);
 if(code)params.set("barcode",code);
 let candidateDataUrl="",candidateHttpUrl="";
 try{
  const endpoint=`/api/product-photo?${params.toString()}`;
  let res=await fetch(endpoint,{credentials:"same-origin",headers:{accept:"application/json"}});
  let text=await res.text();
  if((res.status===502||res.status===504||/^\s*</.test(text))){
   await new Promise(r=>setTimeout(r,800));
   res=await fetch(endpoint,{credentials:"same-origin",headers:{accept:"application/json"}});
   text=await res.text();
  }
  const json=JSON.parse(text);
  if(json?.dataUrl&&/^data:image\//i.test(json.dataUrl))candidateDataUrl=json.dataUrl;
  if(json?.url&&/^https?:\/\//i.test(json.url))candidateHttpUrl=json.url;
 }catch{}
 if(candidateDataUrl){
  const compressed=await compressImageDataUrlToJpeg(candidateDataUrl);
  if(compressed)return compressed;
  if(candidateDataUrl.length<=350000)return candidateDataUrl;
 }
 if(!candidateHttpUrl&&code){
  try{
   const r=await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json`);
   const d=await r.json();
   const u=d?.status===1?(d.product?.image_front_small_url||d.product?.image_url):"";
   if(u&&/^https?:\/\//i.test(u))candidateHttpUrl=u;
  }catch{}
 }
 if(!candidateHttpUrl&&q){
  try{
   const r=await fetch(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=2`);
   const d=await r.json();
   const u=d?.results?.[0]?.thumbnail||d?.results?.[0]?.url||"";
   if(u&&/^https?:\/\//i.test(u))candidateHttpUrl=u;
  }catch{}
 }
 if(candidateHttpUrl){
  const compressed=await compressImageDataUrlToJpeg(candidateHttpUrl);
  if(compressed)return compressed;
  return candidateHttpUrl;
 }
 return "";
}
async function executeSingleWorkspaceAction(action){
 const name=action?.name;
 const args=action?.args&&typeof action.args==="object"?action.args:{};
 const needAuth=()=>{
  if(currentUser&&(db||isWorkspaceMode()))return true;
  throw new Error(t("loginRequired"));
 };
 switch(name){
  case "navigatePage":{
   const page=String(args.page||"").trim();
   if(!$("page-"+page))throw new Error(`Unknown page: ${page}`);
   showPage(page);
   return language==="en"?`Opened ${page}`:`পেজ খোলা হয়েছে: ${page}`;
  }
  case "searchDashboard":{
   const q=String(args.query||"").trim();
   showPage("dashboard");
   if($("search-input"))$("search-input").value=q;
   const lower=q.toLowerCase();
   renderDashboardTable(lower?productsData.filter(p=>(p.name+" "+p.category).toLowerCase().includes(lower)):productsData);
   return q?(language==="en"?`Filtered dashboard for "${q}"`:`"${q}" দিয়ে ড্যাশবোর্ড ফিল্টার করা হয়েছে`):(language==="en"?"Cleared dashboard search":"ড্যাশবোর্ড সার্চ রিসেট করা হয়েছে");
  }
  case "exportMonthlyPdf":{
   const btn=$("download-pdf-btn");
   if(!btn)throw new Error("PDF button unavailable");
   btn.click();
   return language==="en"?"Triggered monthly PDF report":"মাসিক PDF রিপোর্ট তৈরি শুরু হয়েছে";
  }
  case "addProduct":{
   needAuth();
   await onlineSettingsReady;
   const pName=String(args.name||"").trim();
   const category=String(args.category||"").trim()||(args.isElectronics?"ইলেকট্রনিক্স":"General");
   const stock=Math.max(0,args.stock!==undefined&&args.stock!==null?Number(args.stock):1)||0;
   const buyPrice=Math.max(0,Number(args.buyPrice)||0);
   const sellPrice=Math.max(0,Number(args.sellPrice)||0);
   const barcode=normalizeBarcode(args.barcode||"");
   if(!pName)throw new Error("Product name required");
   if(barcode&&productsData.some(p=>normalizeBarcode(p.barcode)===barcode))throw new Error(t("barcodeDuplicate"));
   let img=typeof args.img==="string"&&args.img.trim()?args.img.trim():(typeof args.photoUrl==="string"&&args.photoUrl.trim()?args.photoUrl.trim():"");
   let photoNote="";
   if(!img&&(args.fetchPhotoOnline||args.photoQuery)){
    const fetched=await fetchAndCompressOnlineProductPhoto(String(args.photoQuery||pName).trim(),barcode);
    if(fetched){
     img=fetched;
     photoNote=language==="en"?" (online photo attached)":" — অনলাইন থেকে ছবি যুক্ত করা হয়েছে";
    }else{
     photoNote=language==="en"?" (no online photo found)":" — অনলাইনে ছবি পাওয়া যায়নি";
    }
   }
   const product={
    uid:currentUser.uid,name:pName,category,barcode,
    productType:args.isElectronics||isElectronicsProduct({category,name:pName})?"electronics":"general",
    stock,buyPrice,sellPrice,img,createdAt:new Date().toISOString()
   };
   const added=await addDoc(collection(db,"products"),product);
   if(onlineEnabled){try{await publishOnlineProduct({id:added.id,...product})}catch{}}
   const codeInfo=barcode?(language==="en"?`, Barcode: ${barcode}`:`, বারকোড ${barcode}`):"";
   return language==="en"
    ?`Added product: ${pName} (Stock: ${stock}, Price: ৳${sellPrice}${codeInfo})${photoNote}`
    :`পণ্য যোগ হয়েছে: ${pName} (স্টক ${stock}টি, দাম ৳${sellPrice}${codeInfo})${photoNote}`;
  }
  case "queryInventory":{
   const threshold=Math.max(1,Number(args.threshold)||5);
   const q=String(args.query||"").trim().toLowerCase();
   const lowOnly=Boolean(args.lowStockOnly);
   let matched=productsData.slice();
   if(q)matched=matched.filter(p=>(String(p.name||"")+" "+String(p.category||"")+" "+String(p.barcode||"")).toLowerCase().includes(q));
   if(lowOnly)matched=matched.filter(p=>(+p.stock||0)<=threshold);
   if(!matched.length){
    return lowOnly
     ?(language==="en"?`No low-stock products (≤ ${threshold}).`:`কম স্টকের (≤ ${threshold}টি) কোনো পণ্য নেই।`)
     :(language==="en"?"No matching products found in inventory.":"ইনভেন্টরিতে মিল থাকা কোনো পণ্য পাওয়া যায়নি।");
   }
   const summary=matched.slice(0,8).map(p=>`${p.name}: ৳${+p.sellPrice||0} (${+p.stock||0}টি)`).join(", ");
   return language==="en"
    ?`Inventory (${matched.length} item${matched.length>1?"s":""}): ${summary}`
    :`ইনভেন্টরি (${matched.length}টি): ${summary}`;
  }
  case "sellProduct":{
   needAuth();
   await onlineSettingsReady;
   const p=findProductByNameOrBarcode(args.productName);
   if(!p)throw new Error(language==="en"?`Product not found: ${args.productName}`:`পণ্য পাওয়া যায়নি: ${args.productName}`);
   const qty=Math.max(1,Math.floor(Number(args.quantity)||1));
   if((+p.stock||0)<qty)throw new Error(t("stockEnded"));
   const method=normalizePaymentMethod(args.paymentMethod||"cash");
   await completeProductSale(p,{
    quantity:qty,paymentMethod:method,
    customerPhone:args.customerPhone||"",trxId:args.trxId||"",dueCustomerName:args.customerName||""
   });
   const mLabel=paymentMethodLabel(method);
   return language==="en"?`Sold ${qty}x ${p.name} via ${mLabel}`:`${p.name} (${qty}টি) বিক্রি সেভ হয়েছে (${mLabel})`;
  }
  case "restockProduct":{
   needAuth();
   await onlineSettingsReady;
   const p=findProductByNameOrBarcode(args.productName);
   if(!p)throw new Error(language==="en"?`Product not found: ${args.productName}`:`পণ্য পাওয়া যায়নি: ${args.productName}`);
   const qty=Number(args.quantity);
   if(!Number.isFinite(qty)||qty<=0)throw new Error(t("invalidStock"));
   const stock=(+p.stock||0)+qty;
   await updateDoc(doc(db,"products",p.id),{stock});
   if(onlineEnabled){try{await publishOnlineProduct({...p,stock})}catch{}}
   return language==="en"?`Added ${qty} stock to ${p.name} (Total: ${stock})`:`${p.name}-এ ${qty}টি স্টক যোগ হয়েছে (মোট: ${stock}টি)`;
  }
  case "addComputerService":{
   needAuth();
   const rawService=String(args.serviceName||"Other").trim();
   const serviceName=/photocopy|ফটোকপি/i.test(rawService)&&!/id\s*card/i.test(rawService)?"Document Photocopy":(/print|প্রিন্ট/i.test(rawService)&&!/photo|পা্সপোর্ট|card/i.test(rawService)?"Document Printing":rawService);
   const colorType=["color","bw","non"].includes(args.colorType)?args.colorType:(serviceName==="Document Photocopy"||serviceName==="Document Printing"?"bw":"");
   const pages=Math.max(1,Math.floor(Number(args.pages)||1));
   const rawPrice=Math.max(0,Number(args.price)||0);
   const autoRate=colorType==="color"?10:(serviceName==="Document Photocopy"?3:5);
   const price=rawPrice>0?rawPrice:(["Document Printing","Document Photocopy","ID Card Photocopy","Typing and Printing"].includes(serviceName)?pages*autoRate:0);
   const details=String(args.details||"").trim();
   const paymentMethod=normalizePaymentMethod(args.paymentMethod||"cash");
   const addedComp=await addDoc(collection(db,"computerServices"),{
    uid:currentUser.uid,name:serviceName,type:colorType,qty:pages,
    details,price,paymentMethod,createdAt:new Date().toISOString()
   });
   if(paymentMethod==="bkash"||paymentMethod==="nagad"){
    try{await recordWalletPayment({method:paymentMethod,customerName:serviceName,phone:"",amount:price,note:details||serviceName,sourceColl:"computerServices",sourceId:addedComp?.id||""})}catch{}
   }else if(paymentMethod==="due"&&price>0){
    try{await recordDueEntry({customerName:String(details||serviceName||"").trim()||serviceName,phone:"",amount:price,note:details?`${serviceName} · ${details}`:serviceName})}catch{}
   }
   return language==="en"
    ?`Saved computer service: ${serviceName} (${pages} pcs, ৳${price}, ${paymentMethodLabel(paymentMethod)})`
    :`কম্পিউটার সার্ভিস সেভ হয়েছে: ${serviceName} (${pages}টি, ৳${price}, ${paymentMethodLabel(paymentMethod)})`;
  }
  case "addSchoolStudent":{
   needAuth();
   const schoolName=String(args.schoolName||"").trim();
   const studentName=String(args.studentName||"").trim();
   if(!schoolName||!studentName)throw new Error("School and student name required");
   await addDoc(collection(db,"schoolStudents"),{
    uid:currentUser.uid,schoolName,name:studentName,phone:cleanPhone(String(args.phone||"")),
    className:String(args.className||"").trim(),fee:Math.max(0,Number(args.fee)||0),
    answers:{},createdAt:new Date().toISOString()
   });
   return language==="en"?`Saved student: ${studentName}`:`শিক্ষার্থীর তথ্য সেভ হয়েছে: ${studentName}`;
  }
  case "addSchoolQuestion":{
   needAuth();
   const question=String(args.question||"").trim();
   if(!question)throw new Error("Question required");
   await addDoc(collection(db,"schoolFormQuestions"),{uid:currentUser.uid,question,createdAt:new Date().toISOString()});
   return language==="en"?`Added school form question: ${question}`:`প্রশ্ন যোগ হয়েছে: ${question}`;
  }
  case "addPrintOrder":{
   needAuth();
   const customerName=String(args.customerName||"").trim();
   if(!customerName)throw new Error("Customer name required");
   const phone=cleanPhone(String(args.phone||""));
   const orderType=String(args.orderType||"Print").trim();
   const price=Math.max(0,Number(args.price)||0);
   const paymentMethod=normalizePaymentMethod(args.paymentMethod||"cash");
   const addedPrint=await addDoc(collection(db,"printOrders"),{
    uid:currentUser.uid,name:customerName,phone,
    type:orderType,qty:Math.max(1,Math.floor(Number(args.quantity)||1)),
    price,paymentMethod,createdAt:new Date().toISOString()
   });
   if(paymentMethod==="bkash"||paymentMethod==="nagad"){
    try{await recordWalletPayment({method:paymentMethod,customerName,phone,amount:price,note:orderType,sourceColl:"printOrders",sourceId:addedPrint?.id||""})}catch{}
   }else if(paymentMethod==="due"&&price>0){
    try{await recordDueEntry({customerName,phone,amount:price,note:orderType})}catch{}
   }
   return language==="en"?`Saved print order for ${customerName} (${paymentMethodLabel(paymentMethod)})`:`প্রিন্ট অর্ডার সেভ হয়েছে: ${customerName} (${paymentMethodLabel(paymentMethod)})`;
  }
  case "addBkashTransaction":
  case "addNagadTransaction":{
   needAuth();
   const coll=name==="addBkashTransaction"?"bkashTransactions":"nagadTransactions";
   const rawType=String(args.type||"cash-in").trim().toLowerCase().replace(/\s+/g,"-");
   const txType=["cash-in","cash-out","payment","send-money","bill-pay","float"].includes(rawType)
    ?rawType
    :(/bill|বিল|bilp/i.test(rawType)?"bill-pay":(/out|আউট/.test(rawType)?"cash-out":(/send|সেন্ড/.test(rawType)?"send-money":(/pay|পেমেন্ট/.test(rawType)?"payment":(/float|লোড|b2b/.test(rawType)?"float":"cash-in")))));
   const amount=Math.max(0,Number(args.amount)||0);
   const phone=cleanPhone(String(args.phone||""));
   if(!amount)throw new Error(language==="en"?"Transaction amount required":"লেনদেনের পরিমাণ প্রয়োজন");
   const defaultName=txType==="float"?t("walletBalanceLoad"):(phone||txType.toUpperCase());
   await addDoc(collection(db,coll),{
    uid:currentUser.uid,name:String(args.customerName||defaultName).trim(),phone,
    type:txType,amount,note:String(args.note||"").trim(),createdAt:new Date().toISOString()
   });
   const label=name==="addBkashTransaction"?"bKash":"Nagad";
   return language==="en"?`Saved ${label} ${txType} ৳${amount}`:`${label} ${txType} লেনদেন (৳${amount}) সেভ হয়েছে`;
  }
  case "queryWalletStatus":{
   const prov=String(args.provider||"both").toLowerCase();
   const bMerged=currentUser?buildMergedWalletTransactions("bkash"):[];
   const nMerged=currentUser?buildMergedWalletTransactions("nagad"):[];
   const bAcct=calculateWalletAccounting("bkash",bMerged);
   const nAcct=calculateWalletAccounting("nagad",nMerged);
   const parts=[];
   if(prov!=="nagad"){
    parts.push(language==="en"
     ?`bKash Bal: ৳${bAcct.currentBalance} (Today Comm: ৳${bAcct.todayCommission}, Total Comm: ৳${bAcct.totalCommission})`
     :`বিকাশ ব্যালেন্স: ৳${bAcct.currentBalance} (আজকের কমিশন: ৳${bAcct.todayCommission}, মোট কমিশন: ৳${bAcct.totalCommission})`);
   }
   if(prov!=="bkash"){
    parts.push(language==="en"
     ?`Nagad Bal: ৳${nAcct.currentBalance} (Today Comm: ৳${nAcct.todayCommission}, Total Comm: ৳${nAcct.totalCommission})`
     :`নগদ ব্যালেন্স: ৳${nAcct.currentBalance} (আজকের কমিশন: ৳${nAcct.todayCommission}, মোট কমিশন: ৳${nAcct.totalCommission})`);
   }
   return parts.join(" | ");
  }
  case "addDueRecord":{
   needAuth();
   const customerName=String(args.customerName||"").trim();
   const amount=Math.max(0,Math.round((Number(args.amount)||0)*100)/100);
   if(!customerName||!amount)throw new Error("Customer name and amount required");
   const isPay=args.status==="paid";
   const now=new Date().toISOString();
   const receiptNo=window.SeraDueLedger?.generateReceiptNo?window.SeraDueLedger.generateReceiptNo(isPay?"payment":"due",now):`${isPay?"PAY":"DUE"}-${Date.now()}`;
   await addDoc(collection(db,"dueLedger"),{
    uid:currentUser.uid,name:customerName,phone:cleanPhone(String(args.phone||"")),
    amount,status:isPay?"paid":"due",entryType:isPay?"payment":"due",
    paymentMethod:isPay?"cash":"due",note:String(args.note||"").trim(),
    receiptNo,sourceColl:"jarvis",sourceId:"",...(isPay?{paidAt:now}:{}),createdAt:now
   });
   return language==="en"?`Added due record: ${customerName} (৳${amount})`:`বাকি খাতায় যোগ হয়েছে: ${customerName} (৳${amount})`;
  }
  case "markDuePaid":{
   needAuth();
   const q=String(args.customerName||"").trim().toLowerCase();
   const sum=getDueLedgerSummary();
   const matchAcc=sum.accounts.find(a=>a.balance>0&&String(a.name||"").toLowerCase().includes(q));
   if(!matchAcc)throw new Error(language==="en"?`No unpaid due found for ${args.customerName}`:`বাকি পাওয়া যায়নি: ${args.customerName}`);
   const paymentMethod=normalizePaymentMethod(args.paymentMethod||"cash");
   const rawPay=Number(args.amount)||0;
   const payAmt=rawPay>0?Math.min(rawPay,matchAcc.balance):matchAcc.balance;
   const now=new Date().toISOString();
   const receiptNo=window.SeraDueLedger?.generateReceiptNo?window.SeraDueLedger.generateReceiptNo("payment",now):`PAY-${Date.now()}`;
   const ref=await addDoc(collection(db,"dueLedger"),{
    uid:currentUser.uid,name:matchAcc.name,phone:matchAcc.phone||"",
    amount:Math.round(payAmt*100)/100,status:"paid",entryType:"payment",
    paymentMethod,note:rawPay>0&&rawPay<matchAcc.balance?"Partial due payment":"Due settled",
    receiptNo,sourceColl:"jarvis",sourceId:"",paidAt:now,createdAt:now
   });
   if(paymentMethod==="bkash"||paymentMethod==="nagad"){
    try{await recordWalletPayment({method:paymentMethod,customerName:matchAcc.name,phone:matchAcc.phone||"",amount:payAmt,note:"Due payment",sourceColl:"dueLedger",sourceId:ref?.id||""})}catch{}
   }
   const rem=Math.max(0,Math.round((matchAcc.balance-payAmt)*100)/100);
   return language==="en"
    ?`Recorded ৳${payAmt} payment from ${matchAcc.name} (${paymentMethodLabel(paymentMethod)}). Remaining due: ৳${rem}`
    :`${matchAcc.name}-এর ৳${payAmt} জমা হয়েছে (${paymentMethodLabel(paymentMethod)})। অবশিষ্ট বাকি: ৳${rem}`;
  }
  case "checkCustomerDue":{
   const q=String(args.customerName||"").trim().toLowerCase();
   const sum=getDueLedgerSummary();
   if(!q){
    const list=sum.accounts.filter(a=>a.balance>0).slice(0,8).map(a=>`${a.name}: ৳${a.balance}`).join(", ");
    return language==="en"
     ?`Total unpaid due: ৳${sum.totalOutstanding} (${sum.dueCustomers} customers)${list?" — "+list:""}`
     :`মোট বাকি: ৳${sum.totalOutstanding} (${sum.dueCustomers} জন কাস্টমার)${list?" — "+list:""}`;
   }
   const hits=sum.accounts.filter(a=>String(a.name||"").toLowerCase().includes(q)||String(a.phone||"").includes(q));
   if(!hits.length){
    return language==="en"?`No due account found for "${args.customerName}".`:`"${args.customerName}"-এর কোনো বাকি হিসাব পাওয়া যায়নি।`;
   }
   const a=hits[0];
   return language==="en"
    ?`${a.name}: Total Credit ৳${a.totalDue}, Paid ৳${a.totalPaid}, Current Due ৳${a.balance}`
    :`${a.name}: মোট বাকি ৳${a.totalDue}, মোট জমা ৳${a.totalPaid}, বর্তমান বকেয়া ৳${a.balance}`;
  }
  case "viewOnlineProducts":{
   const dVal=resolveDistrictValue(args.district);
   showPage("online-products");
   if(dVal&&$("online-district-filter")){
    $("online-district-filter").value=dVal;
    loadOnlineProducts(dVal);
   }
   return dVal?(language==="en"?`Loaded online products for ${dVal}`:`অনলাইন পণ্য লোড হয়েছে (${dVal})`):(language==="en"?"Opened online products":"অনলাইন পণ্য পেজ খোলা হয়েছে");
  }
  case "lookupBarcode":{
   const code=String(args.code||"").trim();
   if(!code)throw new Error("Barcode code required");
   showPage("barcode");
   if(barcodePriceInput)barcodePriceInput.value=code;
   showBarcodeSearch(code,false);
   return language==="en"?`Looking up barcode ${code}`:`বারকোড খোঁজা হচ্ছে: ${code}`;
  }
  case "controlBarcodeScanner":{
   const act=args.action==="stop"?"stop":"start";
   showPage("barcode");
   if(act==="start")startBarcodeScanner();
   else stopBarcodeScanner();
   return act==="start"?(language==="en"?"Started barcode scanner":"বারকোড স্ক্যানার চালু হয়েছে"):(language==="en"?"Stopped barcode scanner":"বারকোড স্ক্যানার বন্ধ হয়েছে");
  }
  case "findProductPhotos":{
   const q=String(args.query||"").trim();
   if(!q)throw new Error("Query required");
   showPage("product-photos");
   showProductPhotoSearch(q);
   return language==="en"?`Searching product photos for ${q}`:`পণ্যের ছবি খোঁজা হচ্ছে: ${q}`;
  }
  case "controlCloudStorage":{
   const act=String(args.action||"open_home");
   showPage("cloud");
   if(act==="create_folder"){
    const fname=String(args.folderName||"").trim();
    if(!fname)throw new Error("Folder name required");
    await cloudApi("folders",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:fname,parentId:cloudParentId})});
    await loadCloudStorage();
    return language==="en"?`Created cloud folder "${fname}"`:`ক্লাউড ফোল্ডার তৈরি হয়েছে: ${fname}`;
   }
   if(act==="search"){
    const q=String(args.query||"").trim();
    if($("cloud-search-input"))$("cloud-search-input").value=q;
    await loadCloudStorage();
    return language==="en"?`Filtered cloud storage for "${q}"`:`ক্লাউড স্টোরেজে খোঁজা হয়েছে: ${q}`;
   }
   cloudParentId="";cloudTrail=[];
   await loadCloudStorage();
   return language==="en"?"Opened Cloud Storage":"ক্লাউড স্টোরেজ খোলা হয়েছে";
  }
  case "updateAppearance":{
   let changed=[];
   const nextTheme=normalizeDesignStyle(args.theme);
   if(nextTheme){
    theme=nextTheme;applyTheme();
    changed.push(theme);
   }
   if(["bn","en"].includes(args.language)){
    language=args.language;localStorage.setItem("sera-language",language);applyLanguage();
    changed.push(language);
   }
   return changed.length?(language==="en"?`Updated appearance: ${changed.join(", ")}`:`চেহারা/ভাষা পরিবর্তন হয়েছে: ${changed.join(", ")}`):"No appearance changes";
  }
  case "updateBusinessSettings":{
   needAuth();
   await onlineSettingsReady;
   const bName=args.businessName!==undefined?String(args.businessName):($("business-name")?.value||"");
   const bPhone=args.businessPhone!==undefined?cleanPhone(String(args.businessPhone)):cleanPhone($("business-phone")?.value||"");
   const bAddr=args.businessAddress!==undefined?String(args.businessAddress):($("business-address")?.value||"");
   const bBkash=args.businessBkash!==undefined?cleanPhone(String(args.businessBkash)):shopPaymentSettings.bkash;
   const bBkashType=["Personal","Merchant","Agent"].includes(args.businessBkashType)?args.businessBkashType:shopPaymentSettings.bkashType;
   const bNagad=args.businessNagad!==undefined?cleanPhone(String(args.businessNagad)):shopPaymentSettings.nagad;
   const bNagadType=["Personal","Merchant","Agent"].includes(args.businessNagadType)?args.businessNagadType:shopPaymentSettings.nagadType;
   const nextOnline=typeof args.onlineEnabled==="boolean"?args.onlineEnabled:onlineEnabled;
   const resolvedDist=args.onlineDistrict?resolveDistrictValue(args.onlineDistrict):onlineDistrict;
   if(nextOnline&&!resolvedDist)throw new Error(t("selectBusinessDistrict"));
   await saveBusinessSettings({businessName:bName,businessPhone:bPhone,businessAddress:bAddr,businessWhatsapp:args.businessWhatsapp!==undefined?String(args.businessWhatsapp):($("business-whatsapp")?.value||""),businessHours:args.businessHours!==undefined?String(args.businessHours):($("business-hours")?.value||""),facebookUrl:args.facebookUrl!==undefined?String(args.facebookUrl):($("business-facebook")?.value||""),businessBkash:bBkash,businessBkashType:bBkashType,businessNagad:bNagad,businessNagadType:bNagadType,onlineEnabled:nextOnline,onlineDistrict:resolvedDist});
   if(nextOnline)await syncOnlineListings(currentUser.uid,true,resolvedDist);
   else if(onlineEnabled)await syncOnlineListings(currentUser.uid,false,"");
   onlineEnabled=nextOnline;onlineDistrict=resolvedDist;
   shopPaymentSettings={bkash:bBkash,bkashType:bBkashType,nagad:bNagad,nagadType:bNagadType};
   if($("business-name"))$("business-name").value=bName;
   if($("business-phone"))$("business-phone").value=bPhone;
   if($("business-address"))$("business-address").value=bAddr;
   if($("business-bkash"))$("business-bkash").value=bBkash;
   if($("business-bkash-type"))$("business-bkash-type").value=bBkashType;
   if($("business-nagad"))$("business-nagad").value=bNagad;
   if($("business-nagad-type"))$("business-nagad-type").value=bNagadType;
   if($("online-publish-enabled"))$("online-publish-enabled").checked=onlineEnabled;
   if($("online-publish-district")){$("online-publish-district").value=onlineDistrict;$("online-publish-district").disabled=!onlineEnabled}
   updateSellModalWalletInfo();
   return language==="en"?"Updated business settings":"ব্যবসার সেটিং সেভ হয়েছে";
  }
  case "saveJarvisMemory":{
   const note=String(args.note||"").trim();
   if(!note)throw new Error("Memory note required");
   const category=["notes","projects","preferences","reminders"].includes(args.category)?args.category:"notes";
   if(!jarvisMemory.length)loadJarvisMemory();
   jarvisMemory.unshift({category,note:note.slice(0,300)});
   if(jarvisMemory.length>30)jarvisMemory=jarvisMemory.slice(0,30);
   saveJarvisMemoryStore();
   renderJarvisMemory();
   return language==="en"?`Saved to Jarvis memory: ${note}`:`Jarvis মেমোরিতে সেভ হয়েছে: ${note}`;
  }
  case "controlAssistant":{
   const act=String(args.action||"");
   if(act==="open"){
    showPage("ai-agent");
    return language==="en"?"Switched to Jarvis AI":"Jarvis AI খোলা হয়েছে";
   }
   if(act==="open_hud"){
    window.SeraJarvisHud?.openHud?.();
    return language==="en"?"Opened JARVIS HUD":"JARVIS HUD খোলা হয়েছে";
   }
   if(act==="close_hud"){
    window.SeraJarvisHud?.closeHud?.();
    return language==="en"?"Minimized JARVIS HUD":"JARVIS HUD মিনিমাইজ করা হয়েছে";
   }
   if(act==="voice_on"||act==="voice_off"){
    const on=act==="voice_on";
    jarvisVoiceEnabled=on;
    try{localStorage.setItem("sera-jarvis-voice",on?"1":"0")}catch{}
    const btn=$("jarvis-tts-toggle");
    btn?.classList.toggle("jarvis-toggle-active",on);
    btn?.setAttribute("aria-pressed",on?"true":"false");
    const sp=btn?.querySelector("span");
    if(sp){sp.dataset.i18n=on?"jarvisVoiceOn":"jarvisVoiceOff";sp.textContent=t(sp.dataset.i18n)}
    window.SeraJarvisHud?.syncVoiceToggle?.(on);
    if(!on){window.SeraJarvisHud?.stopSpeaking?.();window.speechSynthesis?.cancel()}
    else window.SeraJarvisHud?.primeSpeech?.();
    return language==="en"?`Jarvis voice ${on?"enabled":"disabled"}`:`Jarvis ভয়েস ${on?"চালু":"বন্ধ"} করা হয়েছে`;
   }
   if(act==="clear_chat"){
    jarvisHistory=[];renderJarvisMessages();
    return language==="en"?"Cleared Jarvis chat":"Jarvis চ্যাট মুছে ফেলা হয়েছে";
   }
   return "Done";
  }
  case "getBusinessSummary":{
   const period=["today","month","all"].includes(args.period)?args.period:"today";
   const now=new Date(),ty=now.getFullYear(),tm=now.getMonth(),td=now.getDate();
   const inPeriod=iso=>{
    if(period==="all")return true;
    const dt=new Date(iso||0);
    if(Number.isNaN(dt.getTime()))return false;
    if(period==="month")return dt.getFullYear()===ty&&dt.getMonth()===tm;
    return dt.getFullYear()===ty&&dt.getMonth()===tm&&dt.getDate()===td;
   };
   const filteredSales=salesData.filter(s=>inPeriod(s.date||s.createdAt));
   const salesTotal=filteredSales.reduce((s,x)=>s+(+x.sellPrice||0),0);
   const profitTotal=filteredSales.reduce((s,x)=>s+(+x.profit||0),0);
   const compTotal=(moduleData.computerServices||[]).filter(c=>inPeriod(c.createdAt)).reduce((s,x)=>s+(+x.price||0),0);
   const printTotal=(moduleData.printOrders||[]).filter(p=>inPeriod(p.createdAt)).reduce((s,x)=>s+(+x.price||0),0);
   const unpaidDue=getDueLedgerTotalOutstanding();
   const lowCount=productsData.filter(p=>(+p.stock||0)<=5).length;
   const pLabel=period==="month"?(language==="en"?"This Month":"এই মাসে"):(period==="all"?(language==="en"?"All Time":"সর্বমোট"):(language==="en"?"Today":"আজকে"));
   return language==="en"
    ?`${pLabel}: Sales ৳${salesTotal}, Profit ৳${profitTotal}, Computer/Print ৳${compTotal+printTotal}, Unpaid Due ৳${unpaidDue}, Low Stock Items ${lowCount}`
    :`${pLabel}: পণ্য বিক্রি ৳${salesTotal}, লাভ ৳${profitTotal}, কম্পিউটার ও প্রিন্ট ৳${compTotal+printTotal}, মোট বাকি ৳${unpaidDue}, কম স্টক ${lowCount}টি`;
  }
  case "openModal":{
   const m=String(args.modal||"").toLowerCase();
   if(m==="add_product"||m==="product"){openProductModal();return language==="en"?"Opened Add Product modal":"নতুন পণ্য যোগের মডাল খোলা হয়েছে";}
   if(m==="subscription"){openSubPayModal(false);return language==="en"?"Opened Subscription Payment modal":"সাবস্ক্রিপশন পেমেন্ট মডাল খোলা হয়েছে";}
   if(m==="auth_login"||m==="login"){openAuthModal("login");return language==="en"?"Opened Login modal":"লগইন মডাল খোলা হয়েছে";}
   if(m==="jarvis_hud"||m==="hud"){window.SeraJarvisHud?.openHud?.();return language==="en"?"Opened JARVIS HUD":"JARVIS HUD খোলা হয়েছে";}
   throw new Error(`Unknown modal: ${m}`);
  }
  case "closeActivePopups":{
   let closed=0;
   ["photo-lightbox-modal","modal","cloud-preview-modal","sell-payment-modal","auth-modal","auth-help-modal","app-dialog-modal"].forEach(id=>{
    const el=$(id);
    if(el&&el.style.display&&el.style.display!=="none"){
     el.style.display="none";
     closed++;
    }
   });
   if($("sub-pay-modal")?.style.display==="flex"&&!subscriptionState.locked){
    closeSubPayModal();
    closed++;
   }
   if(args.includeHud)window.SeraJarvisHud?.closeHud?.();
   return language==="en"
    ?(closed?`Closed ${closed} active popup(s)`:"No active popups were open")
    :(closed?`${closed}টি পপআপ বন্ধ করা হয়েছে`:"কোনো খোলা পপআপ ছিল না");
  }
  case "manageSecurityTimer":{
   if(!window.SeraJarvisHud?.handleSecurityCommand)throw new Error("Security timer module unavailable");
   return window.SeraJarvisHud.handleSecurityCommand(args);
  }
  case "controlVision":{
   const hud=window.SeraJarvisHud;
   if(!hud)throw new Error("JARVIS Vision module unavailable");
   const act=String(args.action||"").toLowerCase();
   const facing=String(args.facing||"").toLowerCase();
   const prompt=typeof args.prompt==="string"?args.prompt:"";
   if(act==="start_camera"||act==="open_camera"||act==="camera"){
    return await hud.startCamera(facing==="user"||facing==="environment"?facing:undefined);
   }
   if(act==="stop_camera"||act==="close_camera"||act==="stop_screen"||act==="close_screen"||act==="stop_vision"){
    hud.stopVision(false);
    return language==="en"?"Stopped live camera/screen feed.":"লাইভ ক্যামেরা/স্ক্রিন ফিড বন্ধ করা হয়েছে।";
   }
   if(act==="flip_camera"||act==="switch_camera"){
    return await hud.flipCamera();
   }
   if(act==="start_screen"||act==="share_screen"||act==="screen"){
    return await hud.startScreenShare();
   }
   if(act==="capture_screen"||act==="screenshot"){
    const snap=await hud.captureAppScreenSnapshot({autoAsk:Boolean(prompt),prompt});
    return snap
     ?(language==="en"?"Captured screen snapshot for JARVIS.":"স্ক্রিন ক্যাপচার করে JARVIS-এ যুক্ত করা হয়েছে।")
     :(language==="en"?"Could not capture screen snapshot.":"স্ক্রিন ক্যাপচার করা যায়নি।");
   }
   if(act==="analyze_view"||act==="inspect_view"){
    return await hud.captureAndAnalyze(prompt);
   }
   throw new Error(`Unknown vision action: ${act}`);
  }
  case "controlBackgroundMode":{
   const hud=window.SeraJarvisHud;
   if(!hud)throw new Error("JARVIS Always-On module unavailable");
   const act=String(args.action||"").toLowerCase();
   if(act==="enable_always_on"||act==="always_on_start"||act==="start_always_on"){
    return await hud.enableAlwaysOnMode();
   }
   if(act==="disable_always_on"||act==="always_on_stop"||act==="stop_always_on"){
    return hud.disableAlwaysOnMode();
   }
   if(act==="toggle_always_on"){
    return await hud.toggleAlwaysOnMode();
   }
   if(act==="open_floating_window"||act==="open_pip"||act==="floating_window"){
    return await hud.openFloatingWindow();
   }
   if(act==="close_floating_window"||act==="close_pip"){
    return hud.closeFloatingWindow();
   }
   throw new Error(`Unknown background mode action: ${act}`);
  }
  case "executeUniversalTask":{
   const taskType=String(args.taskType||"").toLowerCase();
   const target=String(args.target||"").toLowerCase();
   const query=String(args.query||"").trim();
   const phone=String(args.phone||"").replace(/[^\d+]/g,"");
   const text=String(args.text||query||"").trim();
   const title=String(args.title||query||"").trim();
   if(taskType==="set_reminder"){
    if(!window.SeraJarvisHud?.scheduleReminder)throw new Error("Reminder module unavailable");
    return window.SeraJarvisHud.scheduleReminder(title||text,args.delaySeconds||60);
   }
   if(taskType==="cancel_reminder"){
    return window.SeraJarvisHud?.cancelReminders?.()||(language==="en"?"No reminders active.":"কোনো রিমাইন্ডার নেই।");
   }
   if(taskType==="copy_text"){
    if(!text)throw new Error(language==="en"?"Nothing to copy":"কপি করার মতো লেখা নেই");
    await navigator.clipboard?.writeText(text).catch(()=>{});
    return {
     text:language==="en"?"Copied text to clipboard.":"লেখা ক্লিপবোর্ডে কপি করা হয়েছে।",
     copyText:text,
     shareText:text
    };
   }
   if(taskType==="share_text"){
    if(!text)throw new Error(language==="en"?"Nothing to share":"শেয়ার করার মতো লেখা নেই");
    if(typeof navigator.share==="function"){
     try{await navigator.share({title:title||"JARVIS",text})}catch{}
    }else{
     await navigator.clipboard?.writeText(text).catch(()=>{});
    }
    return {
     text:language==="en"?"Ready to share across your apps.":"অন্য অ্যাপে শেয়ার করার জন্য প্রস্তুত।",
     copyText:text,
     shareText:text,
     title:title||"JARVIS"
    };
   }
   if(taskType==="download_note"){
    if(!text)throw new Error(language==="en"?"No note content to download":"ডাউনলোড করার মতো লেখা নেই");
    const safeName=(title||"jarvis-note").replace(/[^a-zA-Z0-9\u0980-\u09FF_-]+/g,"-").slice(0,40)+".txt";
    const blob=new Blob([text],{type:"text/plain;charset=utf-8"});
    const a=document.createElement("a");
    a.href=URL.createObjectURL(blob);
    a.download=safeName;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    return {
     text:language==="en"?`Downloaded note: ${safeName}`:`নোট ডাউনলোড হয়েছে: ${safeName}`,
     copyText:text,
     downloadName:safeName,
     downloadContent:text
    };
   }
   if(taskType==="external_link"){
    let actionUrl="";
    let actionLabel=language==="en"?"Open External App":"বাইরের অ্যাপ খুলুন";
    if(target==="youtube"){
     actionUrl=`https://www.youtube.com/results?search_query=${encodeURIComponent(query||"")}`;
     actionLabel=language==="en"?"Open on YouTube":"YouTube-এ দেখুন";
    }else if(target==="google_maps"||target==="maps"){
     actionUrl=`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query||"")}`;
     actionLabel=language==="en"?"Open Google Maps":"Google Maps খুলুন";
    }else if(target==="whatsapp"){
     const digits=phone.replace(/\+/g,"");
     actionUrl=`https://wa.me/${digits}?text=${encodeURIComponent(text||"")}`;
     actionLabel=language==="en"?"Open WhatsApp":"WhatsApp-এ পাঠান";
    }else if(target==="gmail"||target==="email"){
     actionUrl=`mailto:?subject=${encodeURIComponent(title||"")}&body=${encodeURIComponent(text||"")}`;
     actionLabel=language==="en"?"Open Email App":"ইমেইল অ্যাপ খুলুন";
    }else if(target==="translate"){
     actionUrl=`https://translate.google.com/?sl=auto&tl=${language==="en"?"bn":"en"}&text=${encodeURIComponent(text||query||"")}&op=translate`;
     actionLabel=language==="en"?"Open Google Translate":"Google Translate খুলুন";
    }else if(target==="call"&&phone){
     actionUrl=`tel:${phone}`;
     actionLabel=language==="en"?`Call ${phone}`:`কল করুন ${phone}`;
    }else if(target==="url"&&/^https?:\/\//i.test(String(args.url||""))){
     actionUrl=String(args.url);
     actionLabel=title||(language==="en"?"Open Website":"ওয়েবসাইট খুলুন");
    }else{
     actionUrl=`https://www.google.com/search?q=${encodeURIComponent(query||text||"")}`;
     actionLabel=language==="en"?"Search on Google":"Google-এ খুঁজুন";
    }
    return {
     text:language==="en"?`Ready: ${actionLabel}${query?` (${query})`:""}`:`প্রস্তুত: ${actionLabel}${query?` (${query})`:""}`,
     actionUrl,
     actionLabel,
     copyText:text||query||actionUrl
    };
   }
   throw new Error(`Unknown universal task: ${taskType}`);
  }
  case "manageRoutine":{
   loadJarvisRoutines();
   const act=String(args.action||"list").toLowerCase();
   const title=String(args.title||"").trim();
   if(act==="list"){
    if(!jarvisRoutines.length)return language==="en"?"No routines scheduled yet.":"এখনো কোনো রুটিন সেট করা নেই।";
    return jarvisRoutines.map(r=>`${r.title} (${formatRoutineScheduleLabel(r)}) — ${r.enabled?"ON":"OFF"}`).join(" | ");
   }
   if(act==="add"){
    const schedType=["daily","weekly","interval"].includes(args.scheduleType)?args.scheduleType:"daily";
    const timeStr=/^\d{1,2}:\d{2}$/.test(String(args.time||""))?String(args.time).padStart(5,"0"):"09:00";
    const prompt=String(args.prompt||title||(language==="en"?"Give today's sales, due, and low-stock summary":"আজকের বিক্রি, বাকি ও কম স্টকের সারসংক্ষেপ দাও")).trim();
    const routine={
     id:"rtn_"+Date.now().toString(36),
     title:title||prompt.slice(0,42),
     prompt,
     scheduleType:schedType,
     time:timeStr,
     weekday:normalizeRoutineWeekday(args.weekday||"fri"),
     intervalMinutes:Math.max(5,Math.min(1440,Math.round(Number(args.intervalMinutes)||60))),
     enabled:true,
     lastRunKey:"",
     lastRunAt:0,
     createdAt:new Date().toISOString()
    };
    jarvisRoutines.unshift(routine);
    saveJarvisRoutines();
    renderJarvisRoutines();
    ensureJarvisRoutineTicker();
    return language==="en"
     ?`Scheduled routine "${routine.title}" (${formatRoutineScheduleLabel(routine)})`
     :`রুটিন সেট হয়েছে: "${routine.title}" (${formatRoutineScheduleLabel(routine)})`;
   }
   const match=jarvisRoutines.find(r=>title&&r.title.toLowerCase().includes(title.toLowerCase()))||jarvisRoutines[0];
   if(!match)return language==="en"?"No matching routine found.":"মিল থাকা কোনো রুটিন পাওয়া যায়নি।";
   if(act==="delete"){
    jarvisRoutines=jarvisRoutines.filter(r=>r.id!==match.id);
    saveJarvisRoutines();
    renderJarvisRoutines();
    return language==="en"?`Deleted routine "${match.title}"`:`রুটিন মুছে ফেলা হয়েছে: "${match.title}"`;
   }
   if(act==="toggle"){
    match.enabled=typeof args.enabled==="boolean"?args.enabled:!match.enabled;
    saveJarvisRoutines();
    renderJarvisRoutines();
    return language==="en"?`Routine "${match.title}" is now ${match.enabled?"enabled":"paused"}`:`"${match.title}" রুটিন এখন ${match.enabled?"চালু":"বিরতিতে"}`;
   }
   if(act==="run_now"){
    executeJarvisRoutine(match,true);
    return language==="en"?`Running routine "${match.title}" now`:`"${match.title}" রুটিন এখন চালানো হচ্ছে`;
   }
   throw new Error(`Unknown routine action: ${act}`);
  }
  case "queueBackgroundTask":{
   loadJarvisBgTasks();
   const act=String(args.action||"queue").toLowerCase();
   if(act==="list"){
    if(!jarvisBgTasks.length)return language==="en"?"Background task queue is empty.":"ব্যাকগ্রাউন্ড টাস্ক কিউ খালি।";
    return jarvisBgTasks.slice(0,8).map(t=>`${t.title} [${t.status}]`).join(" | ");
   }
   if(act==="clear_completed"){
    jarvisBgTasks=jarvisBgTasks.filter(t=>t.status==="pending"||t.status==="running");
    saveJarvisBgTasks();
    renderJarvisBgTasks();
    return language==="en"?"Cleared finished background tasks.":"সম্পন্ন ব্যাকগ্রাউন্ড টাস্ক মুছে ফেলা হয়েছে।";
   }
   const prompt=String(args.prompt||args.title||"").trim();
   if(!prompt)throw new Error("Background task prompt required");
   const task=enqueueJarvisBackgroundTask({
    title:String(args.title||prompt.slice(0,48)).trim(),
    prompt,
    useSearch:args.useSearch!==false
   });
   return language==="en"
    ?`Queued background task: "${task.title}". You will be notified when ready.`
    :`ব্যাকগ্রাউন্ড টাস্ক কিউতে দেওয়া হয়েছে: "${task.title}"। সম্পন্ন হলে নোটিফিকেশন ও ফলাফল পাবেন।`;
  }
  case "showHudContent":{
   const stage=showJarvisStage({
    title:String(args.title||(language==="en"?"JARVIS Stage":"JARVIS স্টেজ")).trim(),
    content:String(args.content||"").trim(),
    kind:String(args.kind||"report").trim(),
    url:String(args.url||"").trim()
   });
   return {
    text:language==="en"?`Displayed "${stage.title}" in Content Stage.`:`কন্টেন্ট স্টেজে দেখানো হয়েছে: "${stage.title}"`,
    copyText:stage.content,
    actionUrl:stage.url||"",
    actionLabel:stage.url?(language==="en"?"Open Link":"লিংক খুলুন"):""
   };
  }
  case "controlRemoteDevices":{
   const act=String(args.action||"open_pairing").toLowerCase();
   const targetDevice=String(args.targetDevice||"all").toLowerCase();
   const hud=window.SeraJarvisHud;
   if(!hud?.openRemoteHub)throw new Error("Remote Hub is unavailable.");
   if(act==="open_pairing"||act==="regenerate_qr"){
    const pairing=await hud.openRemoteHub({regenerate:act==="regenerate_qr"});
    return {
     text:language==="en"
      ?`Remote Pairing Hub ready (Room ${pairing.roomCode}). Scan the QR on Android or download the Windows 11 PowerShell agent.`
      :`রিমোট পেয়ারিং হাব চালু হয়েছে (রুম ${pairing.roomCode})। Android ফোনে QR স্ক্যান করুন অথবা Windows 11 এর জন্য WIN11 .PS1 চালান।`,
     actionUrl:pairing.companionUrl||"",
     actionLabel:language==="en"?"Open Remote Controller":"রিমোট কন্ট্রোলার খুলুন",
     copyText:pairing.companionUrl||""
    };
   }
   if(act==="list_devices"){
    await hud.loadRemotePairing(false);
    const st=hud.getRemoteState?.()||{};
    const devs=Array.isArray(st.devices)?st.devices:[];
    if(!devs.length){
     return language==="en"
      ?`Room ${st.roomCode||"--"} active, 0 paired devices online right now.`
      :`রুম ${st.roomCode||"--"} চালু আছে, তবে এখন কোনো রিমোট ডিভাইস সংযুক্ত নেই।`;
    }
    return language==="en"
     ?`Room ${st.roomCode}: ${devs.length} device(s) online — ${devs.map(d=>`${d.deviceName} (${d.deviceType})`).join(", ")}`
     :`রুম ${st.roomCode}: ${devs.length}টি ডিভাইস সংযুক্ত — ${devs.map(d=>`${d.deviceName} (${d.deviceType})`).join(", ")}`;
   }
   const typeMap={
    send_prompt:"jarvis_prompt",
    speak_remote:"tts_speak",
    push_clipboard:"clipboard_push",
    open_url:"open_url",
    lock_remote:"lock_workspace"
   };
   const cmdType=typeMap[act];
   if(!cmdType)throw new Error(`Unknown remote action: ${act}`);
   const out=await hud.dispatchRemoteCommand({
    type:cmdType,
    text:String(args.text||""),
    url:String(args.url||""),
    targetDevice
   });
   return language==="en"
    ?`Dispatched "${cmdType}" to ${targetDevice} in Room ${out.roomCode}.`
    :`রুম ${out.roomCode}-এ ${targetDevice} ডিভাইসে নির্দেশ (${cmdType}) পাঠানো হয়েছে।`;
  }
  default:
   throw new Error(`Unsupported action: ${name}`);
 }
}
async function executeWorkspaceActions(actions){
 const results=[];
 if(!Array.isArray(actions))return results;
 for(const action of actions){
  try{
   const out=await executeSingleWorkspaceAction(action);
   const item=typeof out==="object"&&out!==null
    ?{ok:true,text:String(out.text||""),name:action?.name||"",actionUrl:out.actionUrl||"",actionLabel:out.actionLabel||"",copyText:out.copyText||"",shareText:out.shareText||"",title:out.title||"",downloadName:out.downloadName||"",downloadContent:out.downloadContent||""}
    :{ok:true,text:String(out||""),name:action?.name||""};
   results.push(item);
   window.SeraJarvisHud?.logAction?.({ok:true,name:action?.name||"",text:item.text});
  }catch(err){
   let msg=err?.message||"Action failed";
   if((err?.code==="permission-denied"||/insufficient permissions/i.test(msg))&&auth?.currentUser&&auth.currentUser.emailVerified===false){
    msg=language==="en"
     ?"Please sign in with Google (or verify your email) so Firestore allows saving data."
     :"ডেটা সেভ করার অনুমতির জন্য অনুগ্রহ করে Google দিয়ে লগইন করুন বা আপনার ইমেইল ভেরিফাই করুন।";
   }
   results.push({ok:false,text:msg,name:action?.name||""});
   window.SeraJarvisHud?.logAction?.({ok:false,name:action?.name||"",text:msg});
  }
 }
 updateJarvisLiveBar();
 return results;
}

// AI Agent (Jarvis — Flagship Business & Productivity Co-Pilot)
function loadJarvisMemory(){
 try{
  let parsed=JSON.parse(localStorage.getItem("sera-jarvis-memory")||"null");
  if(!Array.isArray(parsed)){
   const legacy=JSON.parse(localStorage.getItem("sera-reya-memory")||"[]");
   parsed=Array.isArray(legacy)?legacy:[];
   if(parsed.length)localStorage.setItem("sera-jarvis-memory",JSON.stringify(parsed.slice(0,30)));
  }
  jarvisMemory=parsed.filter(x=>x&&typeof x.note==="string");
 }catch{jarvisMemory=[]}
}
function saveJarvisMemoryStore(){
 try{localStorage.setItem("sera-jarvis-memory",JSON.stringify(jarvisMemory.slice(0,30)))}catch{}
}
function renderJarvisMemory(){
 const countEl=$("jarvis-memory-count"),listEl=$("jarvis-memory-list");
 if(countEl)countEl.textContent=String(jarvisMemory.length);
 if(!listEl)return;
 listEl.replaceChildren();
 if(!jarvisMemory.length){
  const empty=document.createElement("span");
  empty.className="hint";
  empty.textContent=t("jarvisMemoryEmpty");
  listEl.appendChild(empty);
  return;
 }
 jarvisMemory.forEach((item,idx)=>{
  const chip=document.createElement("div");
  chip.className="jarvis-memory-item";
  const cat=document.createElement("span");
  cat.className="jarvis-memory-cat";
  cat.textContent=item.category||"notes";
  const txt=document.createElement("span");
  txt.textContent=item.note;
  const del=document.createElement("button");
  del.type="button";
  del.className="jarvis-copy-btn";
  del.textContent="✕";
  del.onclick=()=>{
   jarvisMemory.splice(idx,1);
   saveJarvisMemoryStore();
   renderJarvisMemory();
  };
  chip.append(cat,txt,del);
  listEl.appendChild(chip);
 });
}
function updateJarvisAttachmentChip(){
 const chip=$("jarvis-file-chip"),nameEl=$("jarvis-file-name");
 if(chip&&nameEl){
  if(!jarvisAttachment){chip.hidden=true;nameEl.textContent=""}
  else{chip.hidden=false;nameEl.textContent=jarvisAttachment.name}
 }
 window.SeraJarvisHud?.syncAttachment?.(jarvisAttachment);
}

// Mark-LVIII Routine Engine, Background Task Queue & Content Stage
const JARVIS_WEEKDAYS=["sun","mon","tue","wed","thu","fri","sat"];
function normalizeRoutineWeekday(val){
 const s=String(val||"fri").trim().toLowerCase().slice(0,3);
 return JARVIS_WEEKDAYS.includes(s)?s:"fri";
}
function formatRoutineScheduleLabel(r){
 if(!r)return "";
 if(r.scheduleType==="interval"){
  return language==="en"?`Every ${r.intervalMinutes||60}m`:`প্রতি ${r.intervalMinutes||60} মিনিট`;
 }
 if(r.scheduleType==="weekly"){
  const dayNamesEn={sun:"Sun",mon:"Mon",tue:"Tue",wed:"Wed",thu:"Thu",fri:"Fri",sat:"Sat"};
  const dayNamesBn={sun:"রবি",mon:"সোম",tue:"মঙ্গল",wed:"বুধ",thu:"বৃহঃ",fri:"শুক্র",sat:"শনি"};
  const d=normalizeRoutineWeekday(r.weekday);
  return `${language==="en"?dayNamesEn[d]:dayNamesBn[d]} · ${r.time||"09:00"}`;
 }
 return `${language==="en"?"Daily":"প্রতিদিন"} · ${r.time||"09:00"}`;
}
function loadJarvisRoutines(){
 try{
  const parsed=JSON.parse(localStorage.getItem("sera-jarvis-routines")||"[]");
  jarvisRoutines=Array.isArray(parsed)?parsed.filter(r=>r&&r.id&&r.prompt):[];
 }catch{jarvisRoutines=[]}
}
function saveJarvisRoutines(){
 try{localStorage.setItem("sera-jarvis-routines",JSON.stringify(jarvisRoutines.slice(0,25)))}catch{}
 updateJarvisRoutinesCount();
}
function loadJarvisBgTasks(){
 try{
  const parsed=JSON.parse(localStorage.getItem("sera-jarvis-bg-tasks")||"[]");
  jarvisBgTasks=Array.isArray(parsed)?parsed.filter(t=>t&&t.id&&t.prompt).map(t=>t.status==="running"?{...t,status:"failed",error:t.error||"Interrupted by reload"}:t):[];
 }catch{jarvisBgTasks=[]}
}
function saveJarvisBgTasks(){
 try{localStorage.setItem("sera-jarvis-bg-tasks",JSON.stringify(jarvisBgTasks.slice(0,20)))}catch{}
 updateJarvisRoutinesCount();
}
function updateJarvisRoutinesCount(){
 const el=$("jarvis-routines-count");
 if(!el)return;
 const activeCount=jarvisRoutines.filter(r=>r.enabled).length+jarvisBgTasks.filter(t=>t.status==="pending"||t.status==="running").length;
 el.textContent=String(activeCount);
}
async function runBackgroundJarvisPrompt(promptText,useSearch=true){
 try{
  const headers=await subAuthHeaders({"content-type":"application/json",accept:"application/json"});
  const res=await fetch("/api/ai-agent/chat",{
   method:"POST",
   credentials:"same-origin",
   headers,
   body:JSON.stringify({
    message:promptText,
    history:[],
    memory:jarvisMemory,
    language,
    provider:jarvisSelectedBrain,
    useSearch:Boolean(useSearch),
    context:buildJarvisContext()
   })
  });
  const text=await res.text();
  let data=null;
  try{data=JSON.parse(text)}catch{}
  if(res.ok&&data&&data.reply){
   if(Array.isArray(data.actions)&&data.actions.length){
    await executeWorkspaceActions(data.actions);
   }
   return {reply:String(data.reply).trim(),sources:Array.isArray(data.sources)?data.sources:[]};
  }
 }catch{}
 const localFb=tryLocalJarvisFallback(promptText,{});
 if(localFb){
  const actionResults=await executeWorkspaceActions(localFb.actions||[]);
  const txt=localFb.reply||actionResults.filter(r=>r.text).map(r=>r.text).join(" · ");
  return {reply:txt||promptText,sources:[]};
 }
 const summaryText=await executeSingleWorkspaceAction({name:"getBusinessSummary",args:{period:"today"}});
 return {reply:String(summaryText||promptText),sources:[]};
}
async function executeJarvisRoutine(routine,manual=false){
 if(!routine)return;
 window.SeraJarvisHud?.playReminderChime?.();
 window.SeraJarvisHud?.logAction?.({
  ok:true,
  name:"manageRoutine",
  text:(language==="en"?"Triggered routine: ":"রুটিন চালু হয়েছে: ")+routine.title
 });
 const out=await runBackgroundJarvisPrompt(routine.prompt,true);
 const summary=(out?.reply||"").trim()||routine.title;
 showJarvisStage({title:routine.title,content:summary,kind:"routine"});
 window.SeraJarvisHud?.notifyIfBackground?.("JARVIS · "+routine.title,summary);
 if(jarvisVoiceEnabled||manual){
  window.SeraJarvisHud?.speak?.(summary,{force:Boolean(manual)});
 }
}
function tickJarvisRoutines(){
 if(!jarvisRoutines.length)return;
 const now=new Date();
 const hh=String(now.getHours()).padStart(2,"0");
 const mm=String(now.getMinutes()).padStart(2,"0");
 const hhmm=`${hh}:${mm}`;
 const todayKey=now.toISOString().slice(0,10);
 const daySlug=JARVIS_WEEKDAYS[now.getDay()];
 let dirty=false;
 for(const r of jarvisRoutines){
  if(!r||!r.enabled)continue;
  if(r.scheduleType==="interval"){
   const intervalMs=Math.max(5,Number(r.intervalMinutes)||60)*60*1000;
   if(!r.lastRunAt||(now.getTime()-r.lastRunAt)>=intervalMs){
    r.lastRunAt=now.getTime();
    r.lastRunKey=now.toISOString().slice(0,16);
    dirty=true;
    executeJarvisRoutine(r,false).catch(()=>{});
   }
  }else if(r.scheduleType==="weekly"){
   const runKey=`${todayKey}-${hhmm}`;
   if(normalizeRoutineWeekday(r.weekday)===daySlug&&r.time===hhmm&&r.lastRunKey!==runKey){
    r.lastRunKey=runKey;
    r.lastRunAt=now.getTime();
    dirty=true;
    executeJarvisRoutine(r,false).catch(()=>{});
   }
  }else{
   const runKey=`${todayKey}-${hhmm}`;
   if(r.time===hhmm&&r.lastRunKey!==runKey){
    r.lastRunKey=runKey;
    r.lastRunAt=now.getTime();
    dirty=true;
    executeJarvisRoutine(r,false).catch(()=>{});
   }
  }
 }
 if(dirty){saveJarvisRoutines();renderJarvisRoutines()}
}
function ensureJarvisRoutineTicker(){
 if(jarvisRoutineTicker)return;
 jarvisRoutineTicker=window.setInterval(tickJarvisRoutines,15000);
}
function renderJarvisRoutines(){
 const list=$("jarvis-routines-list");
 if(!list)return;
 list.replaceChildren();
 updateJarvisRoutinesCount();
 if(!jarvisRoutines.length){
  const empty=document.createElement("div");
  empty.className="jarvis-empty-inline";
  empty.textContent=t("jarvisRoutinesEmpty");
  list.appendChild(empty);
  return;
 }
 jarvisRoutines.forEach(r=>{
  const row=document.createElement("div");
  row.className=`jarvis-routine-row${r.enabled?"":" is-paused"}`;
  const info=document.createElement("div");
  info.className="jarvis-routine-info";
  const ttl=document.createElement("strong");
  ttl.textContent=r.title;
  const meta=document.createElement("span");
  meta.className="jarvis-routine-meta";
  meta.textContent=`${formatRoutineScheduleLabel(r)} · ${r.prompt.slice(0,68)}`;
  info.append(ttl,meta);
  const btns=document.createElement("div");
  btns.className="jarvis-routine-actions";
  const runBtn=document.createElement("button");
  runBtn.type="button";
  runBtn.className="jarvis-copy-btn";
  runBtn.title=language==="en"?"Run Now":"এখনই চালান";
  runBtn.textContent="▶";
  runBtn.onclick=()=>executeJarvisRoutine(r,true);
  const togBtn=document.createElement("button");
  togBtn.type="button";
  togBtn.className=`jarvis-copy-btn${r.enabled?" is-on":""}`;
  togBtn.textContent=r.enabled?(language==="en"?"ON":"চালু"):(language==="en"?"OFF":"বন্ধ");
  togBtn.onclick=()=>{r.enabled=!r.enabled;saveJarvisRoutines();renderJarvisRoutines()};
  const delBtn=document.createElement("button");
  delBtn.type="button";
  delBtn.className="jarvis-copy-btn";
  delBtn.textContent="✕";
  delBtn.onclick=()=>{jarvisRoutines=jarvisRoutines.filter(x=>x.id!==r.id);saveJarvisRoutines();renderJarvisRoutines()};
  btns.append(runBtn,togBtn,delBtn);
  row.append(info,btns);
  list.appendChild(row);
 });
}
async function runJarvisBackgroundTask(task){
 if(!task)return;
 task.status="running";
 saveJarvisBgTasks();
 renderJarvisBgTasks();
 try{
  const out=await runBackgroundJarvisPrompt(task.prompt,task.useSearch!==false);
  task.status="completed";
  task.result=String(out?.reply||"").trim()||(language==="en"?"Completed":"সম্পন্ন হয়েছে");
  task.finishedAt=new Date().toISOString();
  saveJarvisBgTasks();
  renderJarvisBgTasks();
  window.SeraJarvisHud?.playReminderChime?.();
  window.SeraJarvisHud?.logAction?.({
   ok:true,
   name:"queueBackgroundTask",
   text:(language==="en"?"Completed: ":"সম্পন্ন: ")+task.title
  });
  window.SeraJarvisHud?.notifyIfBackground?.("JARVIS · "+task.title,task.result);
  showToast((language==="en"?"Background task completed: ":"ব্যাকগ্রাউন্ড টাস্ক সম্পন্ন: ")+task.title,"success",4200);
 }catch(err){
  task.status="failed";
  task.error=err?.message||"Failed";
  task.finishedAt=new Date().toISOString();
  saveJarvisBgTasks();
  renderJarvisBgTasks();
 }
}
function enqueueJarvisBackgroundTask({title,prompt,useSearch=true}){
 loadJarvisBgTasks();
 const task={
  id:"bgt_"+Date.now().toString(36),
  title:String(title||prompt||"Background Task").slice(0,80),
  prompt:String(prompt||"").slice(0,500),
  useSearch:Boolean(useSearch),
  status:"pending",
  result:"",
  error:"",
  createdAt:new Date().toISOString(),
  finishedAt:""
 };
 jarvisBgTasks.unshift(task);
 if(jarvisBgTasks.length>20)jarvisBgTasks=jarvisBgTasks.slice(0,20);
 saveJarvisBgTasks();
 renderJarvisBgTasks();
 window.setTimeout(()=>runJarvisBackgroundTask(task),120);
 return task;
}
function renderJarvisBgTasks(){
 const list=$("jarvis-bg-tasks-list");
 if(!list)return;
 list.replaceChildren();
 updateJarvisRoutinesCount();
 if(!jarvisBgTasks.length){
  const empty=document.createElement("div");
  empty.className="jarvis-empty-inline";
  empty.textContent=t("jarvisBgEmpty");
  list.appendChild(empty);
  return;
 }
 jarvisBgTasks.forEach(task=>{
  const row=document.createElement("div");
  row.className=`jarvis-routine-row is-task-${task.status}`;
  const info=document.createElement("div");
  info.className="jarvis-routine-info";
  const ttl=document.createElement("strong");
  ttl.textContent=task.title;
  const meta=document.createElement("span");
  meta.className="jarvis-routine-meta";
  const statusLbl={
   pending:language==="en"?"Queued":"অপেক্ষমাণ",
   running:language==="en"?"Running...":"চলছে...",
   completed:language==="en"?"Done":"সম্পন্ন",
   failed:language==="en"?"Failed":"ব্যর্থ"
  }[task.status]||task.status;
  const previewText=task.status==="completed"&&task.result?task.result.slice(0,72):(task.error||task.prompt.slice(0,65));
  meta.textContent=`${statusLbl} · ${previewText}`;
  info.append(ttl,meta);
  const btns=document.createElement("div");
  btns.className="jarvis-routine-actions";
  if(task.status==="completed"&&task.result){
   const viewBtn=document.createElement("button");
   viewBtn.type="button";
   viewBtn.className="jarvis-copy-btn is-on";
   viewBtn.textContent=language==="en"?"Open":"দেখুন";
   viewBtn.onclick=()=>showJarvisStage({title:task.title,content:task.result,kind:"research"});
   btns.appendChild(viewBtn);
  }
  const delBtn=document.createElement("button");
  delBtn.type="button";
  delBtn.className="jarvis-copy-btn";
  delBtn.textContent="✕";
  delBtn.onclick=()=>{jarvisBgTasks=jarvisBgTasks.filter(x=>x.id!==task.id);saveJarvisBgTasks();renderJarvisBgTasks()};
  btns.appendChild(delBtn);
  row.append(info,btns);
  list.appendChild(row);
 });
}
function showJarvisStage({title="",content="",kind="report",url=""}){
 jarvisStageData={
  title:String(title||"JARVIS Stage").slice(0,120),
  content:String(content||""),
  kind:String(kind||"report").toUpperCase().slice(0,18),
  url:/^https?:\/\//i.test(String(url||""))?String(url):""
 };
 [
  {box:$("jarvis-page-stage"),kindEl:$("jarvis-page-stage-kind"),titleEl:$("jarvis-page-stage-title"),bodyEl:$("jarvis-page-stage-body"),linkEl:$("jarvis-page-stage-link")},
  {box:$("jarvis-hud-stage"),kindEl:$("jarvis-hud-stage-kind"),titleEl:$("jarvis-hud-stage-title"),bodyEl:$("jarvis-hud-stage-body"),linkEl:$("jarvis-hud-stage-link")}
 ].forEach(({box,kindEl,titleEl,bodyEl,linkEl})=>{
  if(!box)return;
  box.hidden=false;
  if(kindEl)kindEl.textContent=jarvisStageData.kind;
  if(titleEl)titleEl.textContent=jarvisStageData.title;
  if(bodyEl)formatJarvisReplyDom(bodyEl,jarvisStageData.content);
  if(linkEl){
   if(jarvisStageData.url){linkEl.href=jarvisStageData.url;linkEl.hidden=false}
   else linkEl.hidden=true;
  }
 });
 return jarvisStageData;
}
function closeJarvisStage(){
 jarvisStageData=null;
 [$("jarvis-page-stage"),$("jarvis-hud-stage")].forEach(el=>{if(el)el.hidden=true});
}
function updateJarvisLiveBar(){
 const bar=$("jarvis-live-bar");
 if(!bar)return;
 const totalSales=salesData.reduce((sum,s)=>sum+(+s.sellPrice||0),0);
 const totalDue=getDueLedgerTotalOutstanding();
 const bAcct=currentUser?calculateWalletAccounting("bkash",buildMergedWalletTransactions("bkash")):{currentBalance:0};
 const nAcct=currentUser?calculateWalletAccounting("nagad",buildMergedWalletTransactions("nagad")):{currentBalance:0};
 const pills=[
  {label:t("jarvisLiveProducts"),value:String(productsData.length)},
  {label:t("jarvisLiveSales"),value:"৳"+totalSales},
  {label:t("jarvisLiveDue"),value:"৳"+totalDue},
  {label:t("jarvisLiveBkash"),value:"৳"+bAcct.currentBalance},
  {label:t("jarvisLiveNagad"),value:"৳"+nAcct.currentBalance}
 ];
 bar.replaceChildren();
 pills.forEach(p=>{
  const el=document.createElement("span");
  el.className="jarvis-live-pill";
  const lbl=document.createElement("span");
  lbl.textContent=p.label;
  const val=document.createElement("strong");
  val.textContent=p.value;
  el.append(lbl,val);
  bar.appendChild(el);
 });
 window.SeraJarvisHud?.syncLiveMetrics?.(pills);
}
function appendFormattedInlineText(parent,line){
 const regex=/(\*\*[^*]+\*\*|`[^`]+`)/g;
 let lastIdx=0,match;
 while((match=regex.exec(line))!==null){
  if(match.index>lastIdx){
   parent.appendChild(document.createTextNode(line.slice(lastIdx,match.index)));
  }
  const token=match[0];
  if(token.startsWith("**")){
   const strong=document.createElement("strong");
   strong.textContent=token.slice(2,-2);
   parent.appendChild(strong);
  }else if(token.startsWith("`")){
   const code=document.createElement("code");
   code.textContent=token.slice(1,-1);
   parent.appendChild(code);
  }
  lastIdx=regex.lastIndex;
 }
 if(lastIdx<line.length){
  parent.appendChild(document.createTextNode(line.slice(lastIdx)));
 }
}
function formatJarvisReplyDom(container,text){
 const lines=String(text||"").split(/\r?\n/);
 let currentList=null;
 const flushList=()=>{currentList=null};
 for(const rawLine of lines){
  const line=rawLine.trimEnd();
  const trimmed=line.trim();
  if(!trimmed){flushList();continue}
  if(/^#{1,4}\s+/.test(trimmed)){
   flushList();
   const h4=document.createElement("h4");
   h4.textContent=trimmed.replace(/^#{1,4}\s+/,"");
   container.appendChild(h4);
  }else if(/^([-*•]|\d+\.)\s+/.test(trimmed)){
   if(!currentList){
    currentList=document.createElement("ul");
    container.appendChild(currentList);
   }
   const li=document.createElement("li");
   appendFormattedInlineText(li,trimmed.replace(/^([-*•]|\d+\.)\s+/,""));
   currentList.appendChild(li);
  }else{
   flushList();
   const p=document.createElement("p");
   appendFormattedInlineText(p,trimmed);
   container.appendChild(p);
  }
 }
 if(!container.childNodes.length)container.textContent=String(text||"");
}
function buildJarvisContext(){
 const lowStock=productsData.filter(p=>(+p.stock||0)<=5).slice(0,15).map(p=>({name:p.name,stock:+p.stock||0,sellPrice:+p.sellPrice||0}));
 const dues=getDueLedgerSummary().accounts.filter(a=>a.balance>0).map(a=>({name:a.name,phone:a.phone,amount:a.balance}));
 const totalDue=getDueLedgerTotalOutstanding();
 const now=new Date(),ty=now.getFullYear(),tm=now.getMonth(),td=now.getDate();
 const isTodayIso=iso=>{const d=new Date(iso||0);return !Number.isNaN(d.getTime())&&d.getFullYear()===ty&&d.getMonth()===tm&&d.getDate()===td};
 const isMonthIso=iso=>{const d=new Date(iso||0);return !Number.isNaN(d.getTime())&&d.getFullYear()===ty&&d.getMonth()===tm};
 const todaySalesList=salesData.filter(s=>isTodayIso(s.date||s.createdAt));
 const monthSalesList=salesData.filter(s=>isMonthIso(s.date||s.createdAt));
 const todaySales=todaySalesList.reduce((sum,s)=>sum+(+s.sellPrice||0),0);
 const todayProfit=todaySalesList.reduce((sum,s)=>sum+(+s.profit||0),0);
 const monthSales=monthSalesList.reduce((sum,s)=>sum+(+s.sellPrice||0),0);
 const monthProfit=monthSalesList.reduce((sum,s)=>sum+(+s.profit||0),0);
 const totalSales=salesData.reduce((sum,s)=>sum+(+s.sellPrice||0),0);
 const totalProfit=salesData.reduce((sum,s)=>sum+(+s.profit||0),0);
 const cashSalesTotal=salesData.filter(s=>normalizePaymentMethod(s.paymentMethod||"cash")==="cash").reduce((sum,s)=>sum+(+s.sellPrice||0),0);
 const bkashSalesTotal=salesData.filter(s=>normalizePaymentMethod(s.paymentMethod||"cash")==="bkash").reduce((sum,s)=>sum+(+s.sellPrice||0),0);
 const nagadSalesTotal=salesData.filter(s=>normalizePaymentMethod(s.paymentMethod||"cash")==="nagad").reduce((sum,s)=>sum+(+s.sellPrice||0),0);
 const bMerged=currentUser?buildMergedWalletTransactions("bkash"):[];
 const nMerged=currentUser?buildMergedWalletTransactions("nagad"):[];
 const bAcct=currentUser?calculateWalletAccounting("bkash",bMerged):{openingBalance:0,totalCashIn:0,totalCashOut:0,totalPayment:0,totalSendMoney:0,totalFloat:0,currentBalance:0,totalCommission:0,todayCommission:0,commRate:4.1};
 const nAcct=currentUser?calculateWalletAccounting("nagad",nMerged):{openingBalance:0,totalCashIn:0,totalCashOut:0,totalPayment:0,totalSendMoney:0,totalFloat:0,currentBalance:0,totalCommission:0,todayCommission:0,commRate:4.1};
 const activePage=document.querySelector(".page.active")?.id?.replace(/^page-/,"")||"dashboard";
 return {
  signedIn:Boolean(currentUser),
  activePage,
  theme,
  language,
  onlineEnabled,
  onlineDistrict,
  businessName:$("business-name")?.value.trim()||"",
  shopPaymentSettings,
  productsCount:productsData.length,
  productsSample:productsData.slice(0,25).map(p=>({name:p.name,category:p.category,stock:+p.stock||0,sellPrice:+p.sellPrice||0,barcode:p.barcode||""})),
  totalStock:productsData.reduce((sum,p)=>sum+(+p.stock||0),0),
  lowStockProducts:lowStock,
  salesCount:salesData.length,
  todaySalesCount:todaySalesList.length,
  todaySales,
  todayProfit,
  monthSalesCount:monthSalesList.length,
  monthSales,
  monthProfit,
  totalSales,
  cashSalesTotal,
  bkashSalesTotal,
  nagadSalesTotal,
  bkashBalance:bAcct.currentBalance,
  bkashTodayCommission:bAcct.todayCommission,
  bkashCommission:bAcct.totalCommission,
  bkashAudit:{...bAcct,txCount:bMerged.length,recent:bMerged.slice(0,5).map(tx=>({type:tx.type,amount:+tx.amount||0,name:tx.name||"",source:tx.source||"agent",createdAt:tx.createdAt||""}))},
  nagadBalance:nAcct.currentBalance,
  nagadTodayCommission:nAcct.todayCommission,
  nagadCommission:nAcct.totalCommission,
  nagadAudit:{...nAcct,txCount:nMerged.length,recent:nMerged.slice(0,5).map(tx=>({type:tx.type,amount:+tx.amount||0,name:tx.name||"",source:tx.source||"agent",createdAt:tx.createdAt||""}))},
  totalProfit,
  unpaidDueCount:dues.length,
  totalDue,
  dueSamples:dues.slice(0,25).map(d=>({name:d.name,phone:d.phone||"",amount:+d.amount||0})),
  computerServicesCount:(moduleData.computerServices||[]).length,
  computerServicesRevenue:(moduleData.computerServices||[]).reduce((sum,c)=>sum+(+c.price||0),0),
  schoolStudentsCount:(moduleData.schoolStudents||[]).length,
  printOrdersCount:(moduleData.printOrders||[]).length,
  bkashCount:(moduleData.bkash||[]).length,
  nagadCount:(moduleData.nagad||[]).length,
  cloudItemsInCurrentFolder:(cloudCache.files||[]).length+(cloudCache.folders||[]).length
 };
}
function renderJarvisMessages(){
 const box=$("jarvis-messages");
 if(box){
  box.replaceChildren();
  if(!jarvisHistory.length){
   const welcome=document.createElement("article");
   welcome.className="jarvis-msg jarvis-msg-bot";
   const meta=document.createElement("div");
   meta.className="jarvis-msg-meta";
   meta.textContent="JARVIS";
   const body=document.createElement("div");
   body.className="jarvis-msg-body";
   formatJarvisReplyDom(body,t("jarvisWelcome"));
   welcome.append(meta,body);
   box.appendChild(welcome);
  }else{
   jarvisHistory.forEach(msg=>{
    const item=document.createElement("article");
    item.className=`jarvis-msg ${msg.role==="user"?"jarvis-msg-user":`jarvis-msg-bot${msg.isError?" is-error":""}`}`;
    const meta=document.createElement("div");
    meta.className="jarvis-msg-meta";
    const who=document.createElement("span");
    who.textContent=msg.role==="user"?t("jarvisYou"):(msg.providerLabel?`JARVIS · ${msg.providerLabel}`:"JARVIS");
    meta.appendChild(who);
    if(msg.role==="model"&&msg.text){
     const btnRow=document.createElement("span");
     btnRow.className="jarvis-meta-actions";
     const listenBtn=document.createElement("button");
     listenBtn.type="button";
     listenBtn.className="jarvis-listen-btn";
     listenBtn.textContent=language==="en"?"🔊 Listen":"🔊 শুনুন";
     listenBtn.onclick=()=>{
      window.SeraJarvisHud?.primeSpeech?.();
      if(window.SeraJarvisHud?.speak)window.SeraJarvisHud.speak(msg.text,{force:true});
      else speakJarvisText(msg.text,true);
     };
     const copyBtn=document.createElement("button");
     copyBtn.type="button";
     copyBtn.className="jarvis-copy-btn";
     copyBtn.textContent=t("jarvisCopy");
     copyBtn.onclick=async()=>{
      await navigator.clipboard?.writeText(msg.text).catch(()=>{});
      copyBtn.textContent=t("jarvisCopied");
      setTimeout(()=>{copyBtn.textContent=t("jarvisCopy")},1400);
     };
     btnRow.append(listenBtn,copyBtn);
     meta.appendChild(btnRow);
    }
    const body=document.createElement("div");
    body.className="jarvis-msg-body";
    if(msg.role==="user"){
     body.textContent=msg.attachmentName?`📎 ${msg.attachmentName}\n${msg.text}`:msg.text;
    }else{
     formatJarvisReplyDom(body,msg.text);
    }
    item.append(meta,body);
    if(Array.isArray(msg.sources)&&msg.sources.length){
     const srcWrap=document.createElement("div");
     srcWrap.className="jarvis-sources";
     msg.sources.slice(0,6).forEach(s=>{
      if(!s||typeof s.url!=="string"||!/^https?:\/\//i.test(s.url))return;
      const link=document.createElement("a");
      link.className="jarvis-source-link";
      link.href=s.url;
      link.target="_blank";
      link.rel="noopener noreferrer";
      link.textContent=s.title||s.url;
      srcWrap.appendChild(link);
     });
     if(srcWrap.childNodes.length)item.appendChild(srcWrap);
    }
    if(Array.isArray(msg.actionResults)&&msg.actionResults.length){
     const normalizedReply=String(msg.text||"").trim();
     const distinctResults=msg.actionResults.filter(r=>{
      const hasExtras=Boolean(r?.actionUrl||r?.copyText||r?.shareText||r?.downloadContent);
      const rTxt=String(r?.text||"").trim();
      if(hasExtras)return true;
      if(!rTxt)return false;
      return !normalizedReply||(!normalizedReply.includes(rTxt)&&normalizedReply!==rTxt);
     });
     if(distinctResults.length)appendActionResultsBox(item,distinctResults);
    }
    box.appendChild(item);
   });
   box.scrollTop=box.scrollHeight;
  }
 }
 window.SeraJarvisHud?.syncMessages?.(jarvisHistory);
}
function speakJarvisText(text,force=false){
 if((!jarvisVoiceEnabled&&!force)||!text)return;
 if(window.SeraJarvisHud?.speak){
  window.SeraJarvisHud.speak(text,{force});
  return;
 }
 if(!window.speechSynthesis)return;
 try{
  window.speechSynthesis.cancel();
  const utter=new SpeechSynthesisUtterance(text.slice(0,1500));
  utter.lang=/[\u0980-\u09FF]/.test(text)?"bn-BD":(language==="en"?"en-US":"bn-BD");
  window.speechSynthesis.speak(utter);
 }catch{}
}
function normalizeJarvisDigits(str){
 const bnDigits="০১২৩৪৫৬৭৮৯";
 return String(str||"").replace(/[০-৯]/g,d=>String(bnDigits.indexOf(d)));
}
function evaluateJarvisMath(raw){
 const normalized=normalizeJarvisDigits(raw)
  .replace(/×/g,"*")
  .replace(/÷/g,"/")
  .replace(/গুণ/g,"*")
  .replace(/ভাগ/g,"/")
  .replace(/যোগ/g,"+")
  .replace(/বিয়োগ|বিয়োগ/g,"-");
 const pctMatch=normalized.match(/(\d+(?:\.\d+)?)\s*(?:এর|er|of)\s*(\d+(?:\.\d+)?)\s*%/i)
  ||normalized.match(/(\d+(?:\.\d+)?)\s*%\s*(?:of|এর|er)\s*(\d+(?:\.\d+)?)/i);
 if(pctMatch){
  const isFirstPct=/(\d+(?:\.\d+)?)\s*%\s*(?:of|এর|er)/i.test(normalized);
  const a=Number(pctMatch[1]),b=Number(pctMatch[2]);
  const res=isFirstPct?(b*a/100):(a*b/100);
  if(Number.isFinite(res))return Math.round(res*1e6)/1e6;
 }
 // Ignore standalone dates (e.g. 12-07-2026 or 2026/12/08) and phone numbers (e.g. +88017...)
 if(/^\s*(?:\+88)?01\d{9}\s*$/.test(normalized)||/(?:^|\s)\d{1,4}[-/]\d{1,2}[-/]\d{2,4}(?:\s|$)/.test(normalized))return null;
 const withoutPhones=normalized.replace(/(?:\+88\s*|88)?01\d{9}/g," ");
 const exprMatch=withoutPhones.match(/(\(*\s*-?\d+(?:\.\d+)?\s*\)*(?:\s*[+\-*/%]\s*\(*\s*-?\d+(?:\.\d+)?\s*\)*)+)/);
 const rawExpr=(exprMatch?exprMatch[1]:"").replace(/[^0-9+\-*/().%\s]/g,"").trim();
 // Require at least a binary operator between two numbers (no bare +phone or single number)
 if(!rawExpr||!/\d\s*\)*\s*[+\-*/%]\s*\(*\s*-?\d/.test(rawExpr))return null;
 const tokens=rawExpr.match(/\d+(?:\.\d+)?|[+\-*/()%]/g);
 if(!tokens||tokens.length<3)return null;
 let idx=0;
 const parseExpr=()=>{
  let left=parseTerm();
  while(tokens[idx]==="+"||tokens[idx]==="-"){
   const op=tokens[idx++];
   const right=parseTerm();
   left=op==="+"?(left+right):(left-right);
  }
  return left;
 };
 const parseTerm=()=>{
  let left=parseFactor();
  while(tokens[idx]==="*"||tokens[idx]==="/"||tokens[idx]==="%"){
   const op=tokens[idx++];
   const right=parseFactor();
   if(op==="*")left*=right;
   else if(op==="/"){if(right===0)throw new Error("div0");left/=right}
   else left%=right;
  }
  return left;
 };
 const parseFactor=()=>{
  if(tokens[idx]==="-"){idx++;return -parseFactor()}
  if(tokens[idx]==="+"){idx++;return parseFactor()}
  if(tokens[idx]==="("){
   idx++;
   const val=parseExpr();
   if(tokens[idx]!==")")throw new Error("paren");
   idx++;
   return val;
  }
  const num=Number(tokens[idx++]);
  if(!Number.isFinite(num))throw new Error("nan");
  return num;
 };
 try{
  const result=parseExpr();
  if(idx!==tokens.length||!Number.isFinite(result))return null;
  return Math.round(result*1e6)/1e6;
 }catch{return null}
}
function extractJarvisNameHint(text,patterns){
 for(const re of patterns){
  const m=text.match(re);
  if(m&&m[1]){
   const cleaned=m[1].replace(/[.,:;!?'"()]/g,"").replace(/(?:\s*(?:সাহেবের|ভাইয়ের|ভাইয়ের|ভাই|স্যার)|\s+(?:এর|er|r)|ের)$/u,"").trim();
   if(cleaned)return cleaned;
  }
 }
 return "";
}
function tryLocalJarvisFallback(message,ctx={}){
 const norm=normalizeJarvisDigits(message).trim();
 if(!norm)return null;

 const isEnLang=language==="en";

 // 0. Explicit request to speak/converse in Bengali
 if(/(?:bangla|banglay|বাংলা|বাংলায়).*(?:kotha\s*bol|bolo|bolbe|reply|উত্তর|কথা\s*বল)|(?:kotha\s*bol|bolo|bolbe).*(?:bangla|banglay|বাংলা|বাংলায়)/i.test(norm)){
  const actions=language!=="bn"?[{name:"updateAppearance",args:{language:"bn"}}]:[];
  return {
   reply:"অবশ্যই! এখন থেকে আমি আপনার সাথে সবসময় স্পষ্ট বাংলায় কথা বলব এবং আপনার বাংলা ও বাংলিশ নির্দেশগুলো সাথে সাথে পালন করব।",
   actions,
   label:"লোকাল কো-পাইলট"
  };
 }

 // 1. Greetings / Help / Capabilities / Acknowledgements
 if(/^(hi+|hello+|hey+|hlw|hlo|yo|hola|salam|assalamu\s*alaikum|namaskar|নমস্কার|আসসালামু\s*আলাইকুম|হাই+|হ্যালো+|হেলো+)(\s+(jarvis|jarvi|জার্ভিস|জার্ভি|ভাই|স্যার|sir|buddy|bro))?[!.?।]*$/i.test(norm)||/(কেমন\s*আছো?|কি\s*অবস্থা|কে\s*তুমি|তুমি\s*কে|kemon\s*ach[eo]|kmn\s*ach[eo]|ki\s*obostha|tumi\s*ke|ki\s*korcho|ki\s*korte\s*paro|how\s*are\s*you|who\s*are\s*you|help|সাহায্য|কি\s*(?:কি\s*)?করতে\s*পারো|কমান্ড)/i.test(norm)){
  const activePage=document.querySelector(".page.active")?.id?.replace(/^page-/,"")||"dashboard";
  const reply=isEnLang
   ?`Hello! I am JARVIS (on ${activePage}). Tell me what to do—add products, check stock or dues, log bKash/Nagad, or view today's sales summary.`
   :`হ্যালো! আমি JARVIS। বলুন, কোন কাজটি করব? যেমন পণ্য যোগ করা, স্টক বা বাকি খাতা দেখা, কিংবা বিকাশ/নগদ ও বিক্রির হিসাব।`;
  return {reply,actions:[],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
 }
 if(/^(thanks?|thank\s*you|thx|ok+|okay|fine|good|nice|ধন্যবাদ|শুকরিয়া|ঠিক\s*আছে|আচ্ছা|ভালো|শুভ\s*(?:সকাল|দুপুর|বিকাল|সন্ধ্যা|রাত্রি)|good\s*(?:morning|afternoon|evening|night))[!.?।]*$/i.test(norm)){
  const reply=isEnLang
   ?"You're welcome! Let me know whenever you want to check sales, dues, stock, bKash/Nagad, or log a transaction."
   :"স্বাগতম! ব্যবসার বিক্রি, বাকি, স্টক, প্রিন্ট বা বিকাশ/নগদ হিসাব দেখতে বা এন্ট্রি করতে যেকোনো সময় বলুন।";
  return {reply,actions:[],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
 }

 // 2. Security timer / Lock / Auto-logout
 if(/(cancel|বাতিল).*(timer|টাইমার|লক|lock|লগআউট|logout)|(timer|টাইমার|লক|lock|লগআউট|logout).*(cancel|বাতিল)/i.test(norm)){
  return {reply:"",actions:[{name:"manageSecurityTimer",args:{action:"cancel"}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
 }
 if(/(screen\s*lock|স্ক্রিন\s*লক|auto[- ]?logout|অটো[- ]?লগআউট|\blogout\b|লগআউট)/i.test(norm)){
  const isLogout=/logout|লগআউট/i.test(norm);
  const minMatch=norm.match(/(\d+(?:\.\d+)?)\s*(?:min|minute|minutes|মিনিট)/i);
  const secMatch=norm.match(/(\d+(?:\.\d+)?)\s*(?:sec|second|seconds|সেকেন্ড)/i);
  const hasNow=/now|এখনই|সাথে\s*সাথে/i.test(norm)&&!minMatch&&!secMatch;
  let delaySeconds=60;
  if(minMatch)delaySeconds=Math.round(Number(minMatch[1])*60);
  else if(secMatch)delaySeconds=Math.round(Number(secMatch[1]));
  const action=hasNow?(isLogout?"logout_now":"lock_now"):(isLogout?"schedule_logout":"schedule_lock");
  return {reply:"",actions:[{name:"manageSecurityTimer",args:{action,delaySeconds}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
 }

 // 2.5 PC & Mobile Camera and Screen Vision Controls
 if(/(?:ক্যামেরা|camera|kemera)/i.test(norm)){
  if(/(?:বন্ধ|stop|close|off|disable|bondo|bondho)/i.test(norm)){
   return {reply:"",actions:[{name:"controlVision",args:{action:"stop_camera"}}],label:isEnLang?"Vision Control":"ভিশন কন্ট্রোল"};
  }
  if(/(?:সামনের|front|selfie)/i.test(norm)){
   return {reply:"",actions:[{name:"controlVision",args:{action:"start_camera",facing:"user"}}],label:isEnLang?"Vision Control":"ভিশন কন্ট্রোল"};
  }
  if(/(?:পিছনের|পেছনের|ব্যাক|back|rear)/i.test(norm)){
   return {reply:"",actions:[{name:"controlVision",args:{action:"start_camera",facing:"environment"}}],label:isEnLang?"Vision Control":"ভিশন কন্ট্রোল"};
  }
  if(/(?:বদলাও|বদল|ঘোরাও|flip|switch|change|rotate|turn)/i.test(norm)){
   return {reply:"",actions:[{name:"controlVision",args:{action:"flip_camera"}}],label:isEnLang?"Vision Control":"ভিশন কন্ট্রোল"};
  }
  if(/(?:বিশ্লেষণ|দেখে\s*বল|কী\s*দেখ|কি\s*দেখ|analyze|inspect|read)/i.test(norm)){
   return {reply:"",actions:[{name:"controlVision",args:{action:"analyze_view",prompt:message}}],label:isEnLang?"Vision Control":"ভিশন কন্ট্রোল"};
  }
  if(/(?:চালু|খোলো|খুল|অ্যাক্সেস|অন|দেখো|দেখাও|open|start|enable|access|on|chalu|khul|akses|dekho)/i.test(norm)){
   return {reply:"",actions:[{name:"controlVision",args:{action:"start_camera"}}],label:isEnLang?"Vision Control":"ভিশন কন্ট্রোল"};
  }
 }
 if(/(?:স্ক্রিনশট|screenshot|screen\s*capture|স্ক্রিন\s*ক্যাপচার|capture\s*(?:my\s*)?screen)/i.test(norm)){
  return {reply:"",actions:[{name:"controlVision",args:{action:"capture_screen"}}],label:isEnLang?"Vision Control":"ভিশন কন্ট্রোল"};
 }
 if(/(?:স্ক্রিন|screen|eskrin)/i.test(norm)){
  if(/(?:বন্ধ|stop|close|off|bondo|bondho)/i.test(norm)){
   return {reply:"",actions:[{name:"controlVision",args:{action:"stop_screen"}}],label:isEnLang?"Vision Control":"ভিশন কন্ট্রোল"};
  }
  if(/(?:বিশ্লেষণ|কী\s*আছে|কি\s*আছে|analyze|inspect)/i.test(norm)){
   return {reply:"",actions:[{name:"controlVision",args:{action:"analyze_view",prompt:message}}],label:isEnLang?"Vision Control":"ভিশন কন্ট্রোল"};
  }
  if(/(?:শেয়ার|শেয়ার|দেখো|দেখাও|অ্যাক্সেস|চালু|খোলো|share|watch|view|see|show|start|open|access|dekho|dekh|akses)/i.test(norm)){
   return {reply:"",actions:[{name:"controlVision",args:{action:"start_screen"}}],label:isEnLang?"Vision Control":"ভিশন কন্ট্রোল"};
  }
 }

 // 2.6 Always-On Standby & Floating Window Outside the App
 if(/(?:ভাসমান|ফ্লোটিং|পপআউট|floating|mini\s*window|pip\s*window|অ্যাপের\s*বাইরে\s*উইন্ডো)/i.test(norm)){
  const act=/(?:বন্ধ|stop|close|off|bondo)/i.test(norm)?"close_floating_window":"open_floating_window";
  return {reply:"",actions:[{name:"controlBackgroundMode",args:{action:act}}],label:isEnLang?"Always-On Control":"অলওয়েজ-অন কন্ট্রোল"};
 }
 if(/(?:সব\s*সময়|সবসময়|অ্যাপের\s*বাইরে|অলওয়েজ\s*অন|always[- ]?on|wake\s*word|background\s*mode|sob\s*somoy|bareo|baireo)/i.test(norm)&&!/রিমাইন্ডার|টাইমার|reminder|alarm|ইউটিউব|youtube|গুগল|google|ম্যাপ|maps|হোয়াটসঅ্যাপ|whatsapp/i.test(norm)){
  const act=/(?:বন্ধ|stop|close|off|disable|bondo)/i.test(norm)?"disable_always_on":"enable_always_on";
  return {reply:"",actions:[{name:"controlBackgroundMode",args:{action:act}}],label:isEnLang?"Always-On Control":"অলওয়েজ-অন কন্ট্রোল"};
 }

 // 2.65 Mark-LVIII Routines & Background Tasks
 if(/(?:রুটিন|routine|প্রতিদিন|daily\s*briefing|morning\s*briefing|ব্রিফিং)/i.test(norm)){
  if(/(?:দেখাও|তালিকা|list|show|কি\s*কি|কী\s*কী)/i.test(norm)&&!/যোগ|add|সেট|set|বানাও|create/i.test(norm)){
   return {reply:"",actions:[{name:"manageRoutine",args:{action:"list"}}],label:isEnLang?"Routine Engine":"রুটিন ইঞ্জিন"};
  }
  const timeM=norm.match(/(\d{1,2})[:.](\d{2})/);
  let hh=timeM?Number(timeM[1]):9;
  const mm=timeM?Number(timeM[2]):0;
  if(/রাত|সন্ধ্যা|বিকাল|pm/i.test(norm)&&hh<12)hh+=12;
  const timeStr=`${String(Math.min(23,Math.max(0,hh))).padStart(2,"0")}:${String(Math.min(59,Math.max(0,mm))).padStart(2,"0")}`;
  const schedType=/সপ্তাহ|weekly|শুক্র|friday/i.test(norm)?"weekly":"daily";
  return {
   reply:"",
   actions:[{
    name:"manageRoutine",
    args:{
     action:"add",
     title:isEnLang?"Business Briefing":"ব্যবসার ব্রিফিং",
     scheduleType:schedType,
     time:timeStr,
     weekday:"fri",
     prompt:isEnLang?"Give today's sales, due, bKash/Nagad, and low-stock summary":"আজকের বিক্রি, বাকি, বিকাশ/নগদ ও কম স্টকের সারসংক্ষেপ দাও"
    }
   }],
   label:isEnLang?"Routine Engine":"রুটিন ইঞ্জিন"
  };
 }
 if(/(?:ব্যাকগ্রাউন্ড|background\s*task|রিসার্চ\s*কর|research\s+for|অডিট\s*রিপোর্ট\s*তৈরি|queue\s*task)/i.test(norm)){
  if(/(?:তালিকা|দেখাও|list|status)/i.test(norm)&&!/তৈরি|কর|queue|add|research/i.test(norm)){
   return {reply:"",actions:[{name:"queueBackgroundTask",args:{action:"list"}}],label:isEnLang?"Task Queue":"ব্যাকগ্রাউন্ড টাস্ক"};
  }
  return {
   reply:"",
   actions:[{
    name:"queueBackgroundTask",
    args:{title:norm.slice(0,55),prompt:message,useSearch:jarvisSearchEnabled}
   }],
   label:isEnLang?"Task Queue":"ব্যাকগ্রাউন্ড টাস্ক"
  };
 }

 // 2.68 Windows 11 PC & Android Real-Time Remote Pairing Hub
 if(/(?:পেয়ার|পেয়ার|পেয়ারিং|পেয়ারিং|pair|qr\s*code|কিউআর|pc\s*agent|windows\s*11|উইন্ডোজ|অ্যান্ড্রয়েড.*(?:কানেক্ট|যুক্ত|connect)|android.*(?:connect|pair)|রিমোট\s*(?:হাব|কানেক্ট|কন্ট্রোল|ডিভাইস|লিংক)|remote\s*(?:hub|pair|connect|device|link))/i.test(norm)){
  if(/(?:তালিকা|কয়টি|কয়টি|list|status|connected|কানেক্টেড)/i.test(norm)&&!/নতুন|new|regenerate|qr|কিউআর/i.test(norm)){
   return {reply:"",actions:[{name:"controlRemoteDevices",args:{action:"list_devices"}}],label:isEnLang?"Remote Hub":"রিমোট হাব"};
  }
  const isNew=/(?:নতুন|new|regenerate|refresh|রিসেট|reset)/i.test(norm);
  return {reply:"",actions:[{name:"controlRemoteDevices",args:{action:isNew?"regenerate_qr":"open_pairing"}}],label:isEnLang?"Remote Hub":"রিমোট হাব"};
 }

 // 2.69 Direct Remote Device Dispatch (speak/clipboard/open_url/lock)
 if(/(?:পিসি|pc|অ্যান্ড্রয়েড|android|রিমোট\s*ডিভাইস|remote\s*device)/i.test(norm)&&/(?:বলো|বোলো|কপি|clipboard|খোলো|open|লক|lock|পাঠাও|send)/i.test(norm)){
  if(/(?:লক|lock)/i.test(norm)){
   return {reply:"",actions:[{name:"controlRemoteDevices",args:{action:"lock_remote"}}],label:isEnLang?"Remote Hub":"রিমোট হাব"};
  }
  const urlM=norm.match(/https?:\/\/\S+/i);
  if(urlM){
   return {reply:"",actions:[{name:"controlRemoteDevices",args:{action:"open_url",url:urlM[0]}}],label:isEnLang?"Remote Hub":"রিমোট হাব"};
  }
  const cleanedMsg=norm.replace(/(?:পিসিতে|পিসি|pc|অ্যান্ড্রয়েড|android|রিমোট\s*ডিভাইসে|রিমোট\s*ডিভাইস|remote\s*device|বলো|বোলো|কপি\s*করো|কপি|clipboard|পাঠাও|send|এ|তে)/gi," ").replace(/\s+/g," ").trim();
  if(cleanedMsg){
   const act=/(?:কপি|clipboard)/i.test(norm)?"push_clipboard":"speak_remote";
   return {reply:"",actions:[{name:"controlRemoteDevices",args:{action:act,text:cleanedMsg}}],label:isEnLang?"Remote Hub":"রিমোট হাব"};
  }
 }

 // 2.7 Universal Outside-App Tools (Time/Date, Math, Reminders/Alarms, Google/YouTube/Maps/WhatsApp)
 if(/(?:কয়টা\s*বাজে|কয়টা\s*বাজে|সময়\s*কত|সময়\s*কত|এখন\s*সময়|what\s*time|current\s*time|আজকের\s*তারিখ|আজ\s*কি\s*বার|today'?s?\s*date|what\s*day\s*is\s*it)/i.test(norm)){
  const now=new Date();
  const locale=isEnLang?"en-US":"bn-BD";
  const timeStr=now.toLocaleTimeString(locale,{hour:"2-digit",minute:"2-digit"});
  const dateStr=now.toLocaleDateString(locale,{weekday:"long",year:"numeric",month:"long",day:"numeric"});
  const reply=isEnLang?`Right now it is ${timeStr}, ${dateStr}.`:`এখন সময় ${timeStr}, আজ ${dateStr}।`;
  return {reply,actions:[],label:isEnLang?"Universal Assistant":"ইউনিভার্সাল অ্যাসিস্ট্যান্ট"};
 }
 if(/(?:রিমাইন্ডার|অ্যালার্ম|এলার্ম|reminder|remind\s*me|alarm|টাইমার|timer)/i.test(norm)&&!/লক|lock|লগআউট|logout/i.test(norm)){
  if(/(?:cancel|বাতিল)/i.test(norm)){
   return {reply:"",actions:[{name:"executeUniversalTask",args:{taskType:"cancel_reminder"}}],label:isEnLang?"Universal Assistant":"ইউনিভার্সাল অ্যাসিস্ট্যান্ট"};
  }
  const minM=norm.match(/(\d+(?:\.\d+)?)\s*(?:min|minute|minutes|মিনিট)/i);
  const secM=norm.match(/(\d+(?:\.\d+)?)\s*(?:sec|second|seconds|সেকেন্ড)/i);
  const hrM=norm.match(/(\d+(?:\.\d+)?)\s*(?:hr|hour|hours|ঘণ্টা|ঘন্টা)/i);
  const secs=hrM?Math.round(Number(hrM[1])*3600):(minM?Math.round(Number(minM[1])*60):(secM?Math.round(Number(secM[1])):60));
  const title=norm.replace(/(?:রিমাইন্ডার|অ্যালার্ম|এলার্ম|reminder|remind\s*me|alarm|টাইমার|timer|দাও|সেট\s*করো|করো|পর|পরে|in|after|to|set|a|for|\d+\s*(?:min|minute|minutes|মিনিট|sec|second|seconds|সেকেন্ড|hr|hour|hours|ঘণ্টা|ঘন্টা))/gi," ").replace(/\s+/g," ").trim()||(isEnLang?"JARVIS Reminder":"জার্ভিস রিমাইন্ডার");
  return {reply:"",actions:[{name:"executeUniversalTask",args:{taskType:"set_reminder",title,delaySeconds:secs}}],label:isEnLang?"Universal Assistant":"ইউনিভার্সাল অ্যাসিস্ট্যান্ট"};
 }
 const mathVal=!/বিকাশ|নগদ|bkash|nagad|প্রিন্ট|ফটোকপি|বাকি|due|স্টক|stock|পণ্য|পন্য|product|ponno|pono|mrp|barcod/i.test(norm)?evaluateJarvisMath(norm):null;
 if(mathVal!==null){
  const reply=isEnLang?`The answer is ${mathVal}.`:`হিসাবের ফলাফল হলো ${mathVal}।`;
  return {reply,actions:[{name:"executeUniversalTask",args:{taskType:"copy_text",text:String(mathVal)}}],label:isEnLang?"Calculator":"ক্যালকুলেটর"};
 }
 if(/(?:youtube|ইউটিউব|google\s*maps|গুগল\s*ম্যাপ|ম্যাপে|google\.com|গুগলে|গুগল\s*সার্চ|whatsapp|হোয়াটসঅ্যাপ|হোয়াটসঅ্যাপ|translate\.google|ট্রান্সলেট)/i.test(norm)&&!/কিভাবে|কীভাবে|কেন|how\s+to|why|tips|উপায়|সাহায্য|লেখ|লিখ|write/i.test(norm)){
  let target="google_search";
  if(/youtube|ইউটিউব/i.test(norm))target="youtube";
  else if(/maps|ম্যাপ/i.test(norm))target="google_maps";
  else if(/whatsapp|হোয়াটসঅ্যাপ|হোয়াটসঅ্যাপ/i.test(norm))target="whatsapp";
  else if(/translate|ট্রান্সলেট/i.test(norm))target="translate";
  const phoneM=norm.match(/(?:\+?88)?01\d{9}/);
  let cleanedQ=norm
   .replace(/(?:google\s*maps|গুগল\s*ম্যাপে|গুগল\s*ম্যাপ|ম্যাপে|ম্যাপ|ইউটিউবে|ইউটিউব|youtube|গুগল\s*সার্চ|গুগলে|গুগল|google\.com|google|হোয়াটসঅ্যাপে|হোয়াটসঅ্যাপে|হোয়াটসঅ্যাপ|হোয়াটসঅ্যাপ|whatsapp|ট্রান্সলেট|translate\.google|translate)/gi," ")
   .replace(/(?:সার্চ\s*করো|খোঁজো|খুঁজো|খোজো|সার্চ|দেখাও|দেখো|খোলো|চালাও|মেসেজ\s*দাও|পাঠাও|open|search|find|show|play|message|send)/gi," ")
   .replace(/(?:^|\s)(?:on|in|for|to|এ|তে)(?=\s|$)/gi," ")
   .replace(/\s+/g," ").trim();
  if(target==="whatsapp"&&phoneM){
   cleanedQ=cleanedQ.replace(phoneM[0],"").replace(/\s+/g," ").trim();
  }
  return {
   reply:isEnLang?`Opening ${target.replace("_"," ")} shortcut for you.`:`আপনার জন্য ${target.replace("_"," ")} লিংক তৈরি করা হয়েছে।`,
   actions:[{name:"executeUniversalTask",args:{taskType:"external_link",target,query:cleanedQ||(phoneM?"":message),text:cleanedQ,phone:phoneM?phoneM[0]:""}}],
   label:isEnLang?"External Shortcut":"বাইরের অ্যাপ শর্টকাট"
  };
 }

 // 3. Close open popups & PDF Export
 if(/(close|বন্ধ).*(popup|পপআপ|modal|মডাল|dialog)|(popup|পপআপ|modal|মডাল).*(close|বন্ধ)/i.test(norm)){
  return {reply:"",actions:[{name:"closeActivePopups",args:{includeHud:false}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
 }
 if(/(?:মাসিকের\s*রিপোর্ট|রিপোর্ট\s*পিডিএফ|pdf\s*(?:রিপোর্ট|ডাউনলোড|বের\s*কর)|export\s*(?:monthly\s*)?pdf|download\s*pdf)/i.test(norm)){
  return {reply:"",actions:[{name:"exportMonthlyPdf",args:{}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
 }

 // 4. Profit-loss / Sales / Business Summary
 if(/(profit|loss|summary|revenue|sales?|লাভ|ক্ষতি|সারসংক্ষেপ|হিসাব|আয়|রিপোর্ট|বিক্রি|সেল|lav\s*khoti|hisab|bikri)/i.test(norm)&&!/প্রিন্ট|ফটোকপি|বিকাশ|নগদ|bkash|bikash|nagad|nogod|print|photocopy|fhotocopy|বাকি|baki|bakir|due|যোগ\s*করো|বিক্রি\s*করো|sell\s+|likho|lekho|কিভাবে|কীভাবে|উপায়|টিপস|আইডিয়া|বাড়াবো|কেন|how\s+to|tips|advice|why/i.test(norm)){
  const period=/আজ|today|ajke|aj\b/i.test(norm)?"today":(/month|মাস|mas|এই\s*মাস/i.test(norm)?"month":(/all|সর্বমোট|সব|মোট|total|sob|mot/i.test(norm)?"all":"today"));
  return {reply:"",actions:[{name:"getBusinessSummary",args:{period}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
 }

 // 5. bKash / Nagad balance & commission OR transaction entry
 const mentionsBkash=/bkash|bikash|বিকাশ/i.test(norm);
 const mentionsNagad=/nagad|nogod|নগদ/i.test(norm);
 if(mentionsBkash||mentionsNagad){
  const amtMatch=norm.match(/(\d+(?:\.\d+)?)\s*(?:taka|tk|টাকা)?/i);
  const amount=amtMatch?Number(amtMatch[1]):0;
  if(amount>0&&/(cash\s*-?\s*in|cash\s*-?\s*out|send\s*-?\s*money|bill\s*-?\s*pay|pay\s*bill|bilp[ay]*|payment|float|b2b|ক্যাশ\s*ইন|ক্যাশ\s*আউট|সেন্ড\s*মানি|বিল\s*পে|পেমেন্ট|ফ্লোট|লোড|এন্ট্রি|যোগ|entry|jog|likho|lekho|koro|dao)/i.test(norm)){
   let txType="cash-in";
   if(/bill\s*-?\s*pay|pay\s*bill|bilp[ay]*|বিল\s*পে/i.test(norm))txType="bill-pay";
   else if(/cash\s*-?\s*out|ক্যাশ\s*আউট/i.test(norm))txType="cash-out";
   else if(/send\s*-?\s*money|সেন্ড\s*মানি/i.test(norm))txType="send-money";
   else if(/payment|পেমেন্ট/i.test(norm))txType="payment";
   else if(/float|b2b|ফ্লোট|লোড/i.test(norm))txType="float";
   const actions=[];
   if(mentionsBkash)actions.push({name:"addBkashTransaction",args:{type:txType,amount}});
   if(mentionsNagad)actions.push({name:"addNagadTransaction",args:{type:txType,amount}});
   return {reply:"",actions,label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
  }
  if(!/খোলো|যাও|kholo|jao|open|go\s*to|বিক্রি\s*করো|বিক্রয়|sell\s+|পরিশোধ|জমা|paid/i.test(norm)){
   const provider=mentionsBkash&&mentionsNagad?"both":(mentionsBkash?"bkash":"nagad");
   return {reply:"",actions:[{name:"queryWalletStatus",args:{provider}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
  }
 }

 // 6. Computer Services, Photocopy & Print combined or single logging
 const hasPrintOrCopy=/print|photocopy|fhotocopy|প্রিন্ট|ফটোকপি/i.test(norm);
 if(hasPrintOrCopy&&/\d+/.test(norm)&&!/অর্ডার|order|পপআপ|পেজ\s*খোল/i.test(norm)){
  const actions=[];
  const colorType=/color|রঙিন|কালার|rongin/i.test(norm)?"color":"bw";
  const printM=norm.match(/(\d+)\s*(?:টি|টা|ta|ti|pcs?|pages?|পাতা)?\s*(?:ডকুমেন্ট\s*)?(?:প্রিন্ট|print)/i);
  const copyM=norm.match(/(\d+)\s*(?:টি|টা|ta|ti|pcs?|pages?|পাতা)?\s*(?:ডকুমেন্ট\s*)?(?:ফটোকপি|photocopy|fhotocopy)/i);
  if(printM){
   actions.push({name:"addComputerService",args:{serviceName:"Document Printing",colorType,pages:Math.max(1,Number(printM[1])||1),paymentMethod:"cash"}});
  }
  if(copyM){
   actions.push({name:"addComputerService",args:{serviceName:"Document Photocopy",colorType:"bw",pages:Math.max(1,Number(copyM[1])||1),paymentMethod:"cash"}});
  }
  if(actions.length){
   return {reply:"",actions,label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
  }
 }

 // 7. Due / Ledger Book (Check, Paid, Add — supports Bengali, Banglish, and English)
 if(/বাকি|বকেয়া|বকেয়া|bakir|baki|bokeya|due/i.test(norm)){
  const amtMatch=norm.match(/(\d+(?:\.\d+)?)\s*(?:টাকা|taka|tk)?/i);
  const amount=amtMatch?Number(amtMatch[1]):0;
  const dueStopWords=/^(?:বাকি|বাকির|বকেয়া|বকেয়া|খাতা|খাতায়|খাতায়|নতুন|আমার|আজকে|টাকা|কার|সব|মোট|কত|লেখো|লিখো|যোগ|করো|দাও|bakir|baki|bokeya|khatay|khata|khar|notun|amar|amr|ajke|taka|tk|due|kar|all|total|unpaid|customer|koto|likho|lekho|lekh|jog|add|entry|koro|dao|joma|paid)$/i;
  const cleanDueCandidate=raw=>String(raw||"").replace(/[.,:;!?'"()]/g,"").replace(/(?:\s*(?:সাহেবের|ভাইয়ের|ভাইয়ের|ভাই|স্যার)|\s+(?:এর|er|r)|ের)$/i,"").trim();
  if(/(পরিশোধ|জমা|দিয়েছে|দিয়েছেন|দিয়েছে|দিয়েছেন|পরিশোদ|porishodh|porishod|joma|diyeche|diyesen|paid|pay)/i.test(norm)){
   const matchedDue=(moduleData.due||[]).find(d=>d.status!=="paid"&&d.name&&norm.toLowerCase().includes(String(d.name).toLowerCase()));
   let customerName=matchedDue?.name||extractJarvisNameHint(norm,[
    /^([\u0980-\u09FFa-zA-Z.\s]{2,30}?)(?:\s*(?:সাহেবের|ভাইয়ের|ভাইয়ের|ভাই|স্যার|এর|\u09c7\u09b0|\s+er|\s+r))?\s*(?:\d|বাকির|বাকি|bakir|baki|টাকা|taka|জমা|joma|পরিশোধ|porishodh)/i,
    /(?:from|for)\s+([a-zA-Z\u0980-\u09FF.\s]{2,30})/i
   ]);
   customerName=cleanDueCandidate(customerName);
   if(customerName&&!dueStopWords.test(customerName)){
    const pm=/bkash|bikash|বিকাশ/i.test(norm)?"bkash":(/nagad|nogod|নগদ/i.test(norm)?"nagad":"cash");
    return {reply:"",actions:[{name:"markDuePaid",args:{customerName,amount:amount||undefined,paymentMethod:pm}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
   }
  }
  if(amount>0&&/(যোগ|add|লেখো|লিখো|এন্ট্রি|likho|lekho|lekh|jog|entry|koro|dao|rakho|rakh|খাতায়|খাতায়|খাতা|khatay|khata|khar)/i.test(norm)){
   let customerName=extractJarvisNameHint(norm,[
    /(?:খাতায়|খাতায়|খাতা|khatay|khata|khar|হিসাবে|নামে)\s+([\u0980-\u09FFa-zA-Z.\s]{2,30}?)(?:\s*(?:সাহেবের|ভাইয়ের|ভাইয়ের|ভাই|এর|\u09c7\u09b0|\s+er|\s+r))?\s+(?:বাকির|বাকি|bakir|baki|\d)/i,
    /^([\u0980-\u09FFa-zA-Z.\s]{2,30}?)(?:\s*(?:সাহেবের|ভাইয়ের|ভাইয়ের|ভাই|স্যার|এর|\u09c7\u09b0|\s+er|\s+r))?\s+(?:\d|বাকির|বাকি|bakir|baki|due)/i,
    /for\s+([a-zA-Z\u0980-\u09FF.\s]{2,30})/i
   ]);
   customerName=cleanDueCandidate(customerName);
   if(customerName&&!dueStopWords.test(customerName)){
    return {reply:"",actions:[{name:"addDueRecord",args:{customerName,amount,status:"due"}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
   }
  }
  if(!/খোলো|যাও|kholo|jao|open|go\s*to/i.test(norm)){
   const matchedDue=(moduleData.due||[]).find(d=>d.status!=="paid"&&d.name&&norm.toLowerCase().includes(String(d.name).toLowerCase()));
   let customerName=matchedDue?.name||extractJarvisNameHint(norm,[
    /^([\u0980-\u09FFa-zA-Z.\s]{2,30}?)(?:\s*(?:সাহেবের|ভাইয়ের|ভাইয়ের|ভাই|স্যার|এর|\u09c7\u09b0|\s+er|\s+r))?\s+(?:কত|koto|বাকির|বাকি|bakir|baki)/i,
    /(?:for|of)\s+([a-zA-Z\u0980-\u09FF.\s]{2,30}?)(?:\s+(?:due|balance|baki))?$/i
   ]);
   customerName=cleanDueCandidate(customerName);
   const cleanTarget=customerName&&!dueStopWords.test(customerName)?customerName:"";
   return {reply:"",actions:[{name:"checkCustomerDue",args:cleanTarget?{customerName:cleanTarget}:{}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
  }
 }

 // 8. Product Inventory: Add, Sell, Restock, Low Stock, or Query
 if(/(কম\s*স্টক|low\s*stock|kom\s*stock)/i.test(norm)){
  return {reply:"",actions:[{name:"queryInventory",args:{lowStockOnly:true,threshold:5}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
 }
 const hasProdWord=/(?:প্রোডাক্ট|পণ্য|পন্য|product|prod|ponno|pono|ponner|poner)/i.test(norm);
 const hasAddVerb=/(?:নতুন|notun|যোগ|jog|অ্যাড|add|save|সেভ|তালিকায়|তালিকায়|তালিকার|talikay|talikar|রাখো|rakho)/i.test(norm);
 const hasSellStockCheck=/(?:বিক্রি\s*করো|bikri\s*koro|sell\s+|রিস্টক|restock|স্টক\s*যোগ|বাড়াও|barao|মুছ|ডিলিট|delete|তালিকা\s*দেখাও|কত\s*আছে)/i.test(norm);
 if(hasProdWord&&hasAddVerb&&!hasSellStockCheck){
  const barcodeMatch=norm.match(/(?:বারকোড|বার\s*কোড|[a-z]*barcod[a-z]*)\s*[:ঃ=-]?\s*([0-9০-৯][0-9০-৯\s-]{3,30}[0-9০-৯]|[A-Za-z0-9]{4,32})/i)
   ||norm.match(/\b([0-9০-৯]{4,8}\s+[0-9০-৯]{4,10}|[0-9০-৯]{8,18})\b/);
  const barcode=barcodeMatch?normalizeBarcode(barcodeMatch[1]):"";
  const normNoBarcode=barcodeMatch?norm.replace(barcodeMatch[0]," "):norm;
  const nameMatch=normNoBarcode.match(/(?:পণ্যের\s*নাম|পন্যের\s*নাম|প্রোডাক্টের\s*নাম|product\s*name|ponner\s*(?:nam|name|nema)|poner\s*(?:nam|name|nema)|ponno\s*(?:nam|name|nema)|pono\s*(?:nam|name|nema))\s*[:ঃ=-]?\s*([^,।\n]+?)(?=,|\s+(?:দাম|dam|price|mrp|marp|stock|স্টক|স্টকে|stekase|কেনা|buy|বারকোড|[a-z]*barcod[a-z]*|ছবি|ফটো|[a-z]*phot[0-9a-z]*|image|অনলাইন|onli?ne?|থেকে|theke|thke|add|যোগ)\b|$)/i)
   ||normNoBarcode.match(/(?:প্রোডাক্ট\s*যোগ\s*করো|পণ্য\s*যোগ\s*করো|product\s*jog\s*koro|ponno\s*jog\s*koro|যোগ\s*করো|যোগ|jog\s*koro|jog|add\s*(?:new\s*)?product|add|notun\s*product|notun\s*ponno|product|ponno)\s*[:ঃ-]?\s*(?:(?:যোগ\s*করো|যোগ|jog\s*koro|jog|add)\s*[:ঃ-]?\s*)?([^,।\n]+?)(?=,|\s+(?:দাম|dam|price|mrp|marp|stock|স্টক|স্টকে|stekase|কেনা|buy|বারকোড|[a-z]*barcod[a-z]*|ছবি|ফটো|[a-z]*phot[0-9a-z]*|image|অনলাইন|onli?ne?|থেকে|theke|thke|add|যোগ|\d+\s*(?:টাকা|taka|tk))\b|$)/i);
  const buyMatch=normNoBarcode.match(/(?:কেনা\s*দাম|ক্রয়\s*মূল্য|ক্রয়\s*মূল্য|kena\s*dam|buy\s*price|cost)\s*[:ঃ=-]?\s*(\d+(?:\.\d+)?)/i);
  const normNoBuy=buyMatch?normNoBarcode.replace(buyMatch[0]," "):normNoBarcode;
  const priceMatch=normNoBuy.match(/(?:দাম|বিক্রয়\s*মূল্য|বিক্রয়\s*মূল্য|dam|price|mrp|marp)\s*[:ঃ=-]?\s*(\d+(?:\.\d+)?)/i)||normNoBuy.match(/(\d+(?:\.\d+)?)\s*(?:টাকা|taka|tk)\b/i);
  const stockMatch=normNoBuy.match(/(?:স্টকে|স্টক|stock|stekase|stoc?k)\s*[:ঃ=-]?\s*(\d+)/i)||normNoBuy.match(/(\d+)\s*(?:টি|টা|(?:ta|ti|pcs)(?![a-zA-Z]))/i);
  const sellPrice=priceMatch?Number(priceMatch[1]):0;
  const buyPrice=buyMatch?Number(buyMatch[1]):0;
  const stock=stockMatch?Math.max(0,Number(stockMatch[1])):1;
  const wantsPhotoOnline=/(?:ছবি|ফটো|ইমেজ|ph?ot[0-9a-z]*|image|pic|picture).*(?:অনলাইন|ডাউনলোড|খুঁজে|খুজে|খোজ|নামাও|আনো|নিয়ে|নিয়ে|দাও|সহ|soho|onli?ne?|da?o?w?n?lo[a-z]*|fetch|find|from\s+web)|(?:অনলাইন|onli?ne?).*(?:ছবি|ফটো|ph?ot[0-9a-z]*|image)/i.test(norm);
  const rawName=nameMatch?nameMatch[1].replace(/\s+(?:mrp|marp|dam|price|দাম|barcod|barcode|বারকোড|photo|phot9o|ছবি)$/i,"").trim():"";
  if(rawName){
   const prodArgs={name:rawName,sellPrice,stock,buyPrice,category:"General"};
   if(barcode)prodArgs.barcode=barcode;
   if(wantsPhotoOnline)prodArgs.fetchPhotoOnline=true;
   return {
    reply:"",
    actions:[{name:"addProduct",args:prodArgs}],
    label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"
   };
  }
 }
 const matchedProd=productsData.find(p=>p?.name&&String(p.name).trim().length>=2&&norm.toLowerCase().includes(String(p.name).trim().toLowerCase()));
 if(matchedProd&&/(বিক্রি\s*করো|sell|বিক্রয়|bikri\s*koro)/i.test(norm)){
  const qtyM=norm.match(/(\d+)\s*(?:টি|টা|ta|ti|pcs|পিস)?/i);
  const pm=/bkash|bikash|বিকাশ/i.test(norm)?"bkash":(/nagad|nogod|নগদ/i.test(norm)?"nagad":(/due|বাকি|baki/i.test(norm)?"due":"cash"));
  return {reply:"",actions:[{name:"sellProduct",args:{productName:matchedProd.name,quantity:qtyM?Math.max(1,Number(qtyM[1])):1,paymentMethod:pm}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
 }
 if(matchedProd&&/(স্টক\s*যোগ|restock|বাড়াও|barao)/i.test(norm)){
  const qtyM=norm.match(/(\d+)/);
  if(qtyM){
   return {reply:"",actions:[{name:"restockProduct",args:{productName:matchedProd.name,quantity:Math.max(1,Number(qtyM[1]))}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
  }
 }
 if(matchedProd||(/(প্রোডাক্ট|পণ্য|স্টক|ইনভেন্টরি|product|ponno|inventory|stock)/i.test(norm)&&/(দেখাও|কত|তালিকা|আছে|দাম|dekhao|koto|ache|dam|check|show|list|price)/i.test(norm))){
  return {reply:"",actions:[{name:"queryInventory",args:matchedProd?{query:matchedProd.name}:{}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
 }

 // 9. Page Navigation
 if(/খোলো|খুলুন|খুল|যাও|দেখাও|kholo|khul|jao|dekhao|open|go\s*to|show/i.test(norm)&&!/কিভাবে|কীভাবে|কেন|how\s+to|why/i.test(norm)){
  const pageRules=[
   ["dashboard",/ড্যাশবোর্ড|dashboard|হোম|home/i],
   ["products",/পণ্যের\s*তালিকা|পণ্য\s*তালিকা|products|প্রোডাক্ট|পণ্য|product|ponno/i],
   ["electronics",/ইলেকট্রনিক্স|electronics/i],
   ["computer",/কম্পিউটার\s*সার্ভিস|computer/i],
   ["school",/স্কুল|school|কলেজ|college/i],
   ["print",/কার্ড|ফটো\s*প্রিন্ট|print\s*order/i],
   ["bkash",/বিকাশ|bkash|bikash/i],
   ["nagad",/নগদ|nagad|nogod/i],
   ["due",/বাকি|due|baki/i],
   ["online-products",/অনলাইন\s*পণ্য|online/i],
   ["barcode",/বারকোড|barcode/i],
   ["product-photos",/পণ্যের\s*ছবি|photos/i],
   ["cloud",/ক্লাউড|cloud|drive/i],
   ["admin",/অ্যাডমিন|এডমিন|admin/i],
   ["settings",/সেটিংস|সেটিং|settings/i]
  ];
  for(const [page,re] of pageRules){
   if(re.test(norm)&&$("page-"+page)){
    return {reply:"",actions:[{name:"navigatePage",args:{page}}],label:isEnLang?"Direct Action":"ডাইরেক্ট অ্যাকশন"};
   }
  }
 }

 // 10. Theme / Language / Modal quick direct toggle
 if(/(?:নতুন\s*(?:পণ্য|প্রোডাক্ট)\s*(?:ফর্ম|মডাল)|পণ্য\s*যোগ\s*ফর্ম|add\s*product\s*(?:modal|form)).*(?:খোলো|খুলুন|open)|(?:খোলো|open).*(?:নতুন\s*(?:পণ্য|প্রোডাক্ট)\s*(?:ফর্ম|মডাল)|add\s*product)/i.test(norm)){
  return {reply:"",actions:[{name:"openModal",args:{modal:"add_product"}}],label:isEnLang?"Direct Action":"ডাইরেক্ট অ্যাকশন"};
 }
 if(/(?:ভাষা|language).*(?:ইংরেজি|english)|(?:english|ইংরেজিতে)\s*(?:করো|কথা\s*বলো|set|switch)/i.test(norm)){
  return {reply:"Switched interface language to English.",actions:[{name:"updateAppearance",args:{language:"en"}}],label:"Direct Action"};
 }
 if(/(ট্রান্সপারেন্ট|গ্লাস|ডার্ক|নাইট|লাইট|transparent|glass|dark|night|light)\s*(থিম|মোড|theme|mode)?/i.test(norm)&&(/(থিম|মোড|theme|mode|transparent|glass|ট্রান্সপারেন্ট)/i.test(norm))){
  const nextTheme=/transparent|glass|ট্রান্সপারেন্ট|গ্লাস/i.test(norm)?"glass":(/night|নাইট/i.test(norm)?"night":(/light|লাইট/i.test(norm)?"light":"dark"));
  return {reply:"",actions:[{name:"updateAppearance",args:{theme:nextTheme}}],label:isEnLang?"Local Co-Pilot":"লোকাল কো-পাইলট"};
 }

 return null;
}
async function sendJarvisMessage(rawText,opts={}){
 const message=String(rawText||"").trim();
 const manualAttachment=jarvisAttachment;
 const isVisionControlCmd=/(?:ক্যামেরা|camera|kemera|স্ক্রিন|screen|eskrin|স্ক্রিনশট|screenshot|ভাসমান|ফ্লোটিং|floating|pip|সব\s*সময়|সবসময়|always[- ]?on|background\s*mode).*(?:বন্ধ|stop|close|off|disable|বদল|ঘোরাও|flip|switch|change|rotate|চালু|খোলো|খুল|start|open|share|শেয়ার|শেয়ার|bondo|bondho|অ্যাক্টিভ|active|aktiv)|(?:stop|close|flip|switch|open|start|share|enable|disable)\s+(?:the\s+)?(?:camera|screen|always|floating)\b/i.test(message);
 let activeAttachment=manualAttachment;
 if(!activeAttachment&&!isVisionControlCmd&&window.SeraJarvisHud?.hasActiveVision?.()){
  const frame=window.SeraJarvisHud.captureActiveFrame();
  if(frame)activeAttachment=frame;
 }
 if((!message&&!activeAttachment)||jarvisSending)return;
 jarvisSending=true;
 window.SeraJarvisHud?.setState?.("thinking");
 const input=$("jarvis-input"),sendBtn=$("jarvis-send-btn"),box=$("jarvis-messages");
 const priorHistory=jarvisHistory.filter(item=>!item.isError).slice(-8).map(({role,text})=>({role,text}));
 jarvisHistory.push({role:"user",text:message||(language==="en"?"(File attached)":"(ফাইল সংযুক্ত করা হয়েছে)"),attachmentName:activeAttachment?.name||""});
 renderJarvisMessages();
 if(input)input.value="";
 jarvisAttachment=null;
 if($("jarvis-file-input"))$("jarvis-file-input").value="";
 updateJarvisAttachmentChip();
 if(sendBtn)sendBtn.disabled=true;

 const typing=document.createElement("article");
 typing.className="jarvis-msg jarvis-msg-bot";
 typing.textContent=t("jarvisThinking");
 box?.appendChild(typing);
 if(box)box.scrollTop=box.scrollHeight;

 const commitJarvisTurn=async({reply="",actions=[],sources=[],providerLabel=""})=>{
  const actionResults=await executeWorkspaceActions(actions);
  const actionSpeakParts=actionResults.filter(r=>r.ok&&r.text).map(r=>r.text);
  const actionFailParts=actionResults.filter(r=>!r.ok&&r.text).map(r=>r.text);
  const finalReply=reply||(actionSpeakParts.join(" · "))||(actionFailParts.join(" · "))||(language==="en"?"Action completed.":"নির্দেশনা সম্পন্ন হয়েছে।");
  jarvisHistory.push({role:"model",text:finalReply,providerLabel,sources:Array.isArray(sources)?sources:[],actionResults});
  renderJarvisMessages();
  updateJarvisLiveBar();
  const shouldSpeak=Boolean(opts.forceVoice||jarvisVoiceEnabled);
  window.SeraJarvisHud?.notifyIfBackground?.("JARVIS",finalReply);
  window.SeraJarvisHud?.broadcastSync?.();
  if(shouldSpeak){
   const spokenText=finalReply;
   if(window.SeraJarvisHud?.speak)window.SeraJarvisHud.speak(spokenText,{force:Boolean(opts.forceVoice)});
   else speakJarvisText(spokenText,Boolean(opts.forceVoice));
  }else{
   window.SeraJarvisHud?.setState?.("idle");
  }
 };

 try{
  if(!activeAttachment&&!subscriptionState.locked){
   const directPlan=tryLocalJarvisFallback(message,{preflight:true});
   if(directPlan&&(directPlan.actions?.length||directPlan.reply)){
    await commitJarvisTurn({
     reply:directPlan.reply,
     actions:directPlan.actions,
     sources:[],
     providerLabel:directPlan.label||(language==="en"?"Direct Action":"ডাইরেক্ট অ্যাকশন")
    });
    return;
   }
  }
  const needsWebSearch=jarvisSearchEnabled&&/(?:সার্চ|খোঁজ|খুঁজ|খবর|আজকের|দাম\s*কত|আবহাওয়া|খেলা|রেট|সংবাদ|কে\s*(?:বর্তমান|নতুন|প্রধান)|কত\s*সাল|search|google|news|weather|price|rate|latest|today|current|who\s+is|2025|2026)/i.test(message);
  const headers=await subAuthHeaders({"content-type":"application/json",accept:"application/json"});
  const payloadStr=JSON.stringify({
   message,
   history:priorHistory,
   memory:jarvisMemory,
   language,
   provider:jarvisSelectedBrain,
   useSearch:needsWebSearch,
   attachment:activeAttachment,
   context:buildJarvisContext()
  });
  const callChatApi=async()=>{
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),25000);
   try{
    return await fetch("/api/ai-agent/chat",{method:"POST",credentials:"same-origin",headers,body:payloadStr,signal:controller.signal});
   }catch(err){
    if(err?.name==="AbortError")throw new Error(language==="en"?"Jarvis took too long (25 seconds). Please try again.":"Jarvis উত্তর দিতে বেশি সময় নিচ্ছে (২৫ সেকেন্ড)। অনুগ্রহ করে আবার চেষ্টা করুন।");
    throw err;
   }finally{clearTimeout(timer)}
  };
  let res=await callChatApi();
  let rawBody=await res.text();
  let ctype=(res.headers.get("content-type")||"").toLowerCase();
  for(let attempt=0;attempt<3;attempt++){
   const isTransientHtml=(ctype.includes("text/html")||/^\s*</.test(rawBody))&&!/Sera Business Hub|সেরা বিজনেস হাব|jarvis-hud-overlay/i.test(rawBody);
   const isTransientGateway=res.status===502||res.status===504;
   if(!isTransientHtml&&!isTransientGateway)break;
   try{await fetch("/api/ai-agent/providers?t="+Date.now(),{credentials:"same-origin",cache:"no-store",headers:{accept:"application/json"},signal:AbortSignal.timeout?AbortSignal.timeout(8000):undefined})}catch{}
   await new Promise(r=>setTimeout(r,800*(attempt+1)));
   res=await callChatApi();
   rawBody=await res.text();
   ctype=(res.headers.get("content-type")||"").toLowerCase();
  }
  let data=null;
  try{data=JSON.parse(rawBody)}catch{}
  if(res.status===402&&data?.subscriptionRequired&&data?.subscription){applySubscriptionState(data.subscription,true)}

  const isCookieCheck=String(res.url||"").includes("__cookie_check")||/<title>\s*Cookie check\s*<\/title>|__SECURE-aistudio_auth_flow_may_set_cookies|verifyCanSetCookies|authFlowTestCookieIsSet|_aistudio-iframe\.js|accounts\.google\.com/i.test(rawBody);
  const isSpaIndexHtml=/Sera Business Hub|সেরা বিজনেস হাব|jarvis-hud-overlay|jarvis-page-root/i.test(rawBody);
  const isWarmupHtml=/warmup|app is starting|please wait|loading app/i.test(rawBody);
  const looksLikeHtml=ctype.includes("text/html")||/^\s*</.test(rawBody);

  let failureKind="";
  let serverError="";
  if(res.status===402){
   failureKind="subscription_required";
   serverError=data?.error||rawBody.slice(0,180)||"HTTP 402";
  }else if(isCookieCheck){
   failureKind="cookie_check";
   serverError=language==="en"
    ?"Preview session check intercepted the request. Reload the page or sign in with Google in this browser."
    :"ব্রাউজার প্রিভিউ সেশন যাচাইয়ের কারণে রিকোয়েস্ট আটকে গেছে। পেজটি রিলোড করুন অথবা এই ব্রাউজারে Google লগইন করুন।";
  }else if(looksLikeHtml){
   failureKind="html_fallback";
   const htmlTitle=(rawBody.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||"").replace(/\s+/g," ").trim().slice(0,70);
   let probeJson=null;
   try{
    const pRes=await fetch("/api/ai-agent/providers?t="+Date.now(),{credentials:"same-origin",cache:"no-store",headers:{accept:"application/json"},signal:AbortSignal.timeout?AbortSignal.timeout(8000):undefined});
    const pText=await pRes.text();
    probeJson=JSON.parse(pText);
   }catch{}
   const geminiProvider=Array.isArray(probeJson?.providers)?probeJson.providers.find(p=>p.id==="gemini"):null;
   if(geminiProvider&&!geminiProvider.configured){
    failureKind="missing_key";
    serverError=language==="en"
     ?"GEMINI_API_KEY is not configured yet. Add GEMINI_API_KEY in Settings > Secrets."
     :"Settings > Secrets-এ GEMINI_API_KEY যুক্ত করা নেই। কী যোগ করলে সাধারণ সব প্রশ্নও উত্তর দেবে।";
   }else if(isSpaIndexHtml){
    serverError=language==="en"
     ?"Static host returned index.html instead of /api/ai-agent/chat. Run `npm start` or deploy backend functions with GEMINI_API_KEY."
     :"বর্তমান হোস্টিংয়ে `/api/ai-agent/chat` ব্যাকএন্ড চালু নেই। পূর্ণ Gemini AI-এর জন্য নোড সার্ভার বা ফাংশনসহ চালান।";
   }else if(geminiProvider?.configured){
    serverError=language==="en"
     ?"AI Brain backend is online, but this browser's preview proxy blocked the POST request. Reload the page and try again."
     :"ব্যাকএন্ড চালু আছে, কিন্তু ব্রাউজার প্রিভিউ প্রক্সি POST রিকোয়েস্ট আটকে দিয়েছে। পেজ রিলোড করে আবার চেষ্টা করুন।";
   }else if(isWarmupHtml){
    serverError=language==="en"
     ?"Preview proxy is loading or requires Google sign-in in this browser. Please reload the page."
     :"প্রিভিউ প্রক্সি লোড হচ্ছে বা এই ব্রাউজারে Google সেশন দরকার। পেজটি রিলোড করে আবার চেষ্টা করুন।";
   }else{
    const detail=htmlTitle?` [${htmlTitle}]`:"";
    serverError=language==="en"
     ?`Server returned HTML (HTTP ${res.status})${detail} instead of JSON for /api/ai-agent/chat.`
     :`সার্ভার থেকে JSON-এর বদলে HTML (HTTP ${res.status})${detail} এসেছে।`;
   }
  }else if(!res.ok){
   failureKind=res.status===503?"missing_key":((res.status===404||res.status===405)?"method_or_not_found":"http_error");
   serverError=data?.error||rawBody.slice(0,180)||`HTTP ${res.status}`;
  }else if(!data||typeof data!=="object"){
   failureKind="invalid_json";
   serverError=language==="en"
    ?"Invalid JSON response from Jarvis server. Please reload and try again."
    :"Jarvis সার্ভার থেকে সঠিক JSON উত্তর পাওয়া যায়নি। পেজ রিলোড করে আবার চেষ্টা করুন।";
  }

  if(failureKind){
   if(!activeAttachment&&failureKind!=="subscription_required"&&res.status!==403){
    const fallback=tryLocalJarvisFallback(message,{failureKind,serverError});
    if(fallback){
     await commitJarvisTurn({reply:fallback.reply,actions:fallback.actions,sources:[],providerLabel:fallback.label});
     return;
    }
   }
   throw new Error(serverError);
  }

  const reply=String(data.reply||"").trim();
  const actions=Array.isArray(data.actions)?data.actions:[];
  if(!reply&&!actions.length)throw new Error(data.error||(language==="en"?"Jarvis returned an empty reply. Please try again.":"Jarvis কোনো উত্তর দেয়নি। অনুগ্রহ করে আবার চেষ্টা করুন।"));
  await commitJarvisTurn({reply,actions,sources:Array.isArray(data.sources)?data.sources:[],providerLabel:data.providerLabel||""});
 }catch(err){
  const isNetworkErr=!err?.message||/failed to fetch|networkerror|load failed/i.test(String(err.message));
  if(!activeAttachment&&isNetworkErr){
   const fallback=tryLocalJarvisFallback(message,{failureKind:"network_error",serverError:err?.message||""});
   if(fallback){
    await commitJarvisTurn({reply:fallback.reply,actions:fallback.actions,sources:[],providerLabel:fallback.label});
    return;
   }
  }
  const errMsg=String(err?.message||"").trim()||(language==="en"?"Request failed.":"অনুরোধ সম্পন্ন হয়নি।");
  jarvisHistory.push({role:"model",text:`⚠️ ${errMsg}`,isError:true});
  renderJarvisMessages();
  window.SeraJarvisHud?.setState?.("idle");
 }finally{
  jarvisSending=false;
  if(sendBtn)sendBtn.disabled=false;
  if($("page-ai-agent")?.classList.contains("active"))input?.focus();
 }
}
function syncJarvisVoiceBtnUi(){
 const btn=$("jarvis-tts-toggle");
 if(btn){
  btn.classList.toggle("jarvis-toggle-active",jarvisVoiceEnabled);
  btn.setAttribute("aria-pressed",jarvisVoiceEnabled?"true":"false");
  const span=btn.querySelector("span");
  if(span){
   span.dataset.i18n=jarvisVoiceEnabled?"jarvisVoiceOn":"jarvisVoiceOff";
   span.textContent=t(span.dataset.i18n);
  }
 }
 window.SeraJarvisHud?.syncVoiceToggle?.(jarvisVoiceEnabled);
}
async function syncJarvisBrainOptions(){
 const sel=$("jarvis-brain-select");
 if(!sel)return;
 sel.value=jarvisSelectedBrain;
 try{
  const res=await fetch("/api/ai-agent/providers",{credentials:"same-origin",headers:{accept:"application/json"}});
  const data=await res.json().catch(()=>null);
  if(!Array.isArray(data?.providers))return;
  for(const p of data.providers){
   const opt=sel.querySelector(`option[value="${p.id}"]`);
   if(opt)opt.textContent=p.configured?`${p.label} ✓`:`${p.label}`;
  }
 }catch{}
}
function initJarvisView(){
 if(!jarvisInitialized){
  jarvisInitialized=true;
  loadJarvisMemory();
  renderJarvisMemory();
  loadJarvisRoutines();
  renderJarvisRoutines();
  loadJarvisBgTasks();
  renderJarvisBgTasks();
  ensureJarvisRoutineTicker();
  renderJarvisMessages();
 }
 syncJarvisVoiceBtnUi();
 syncJarvisBrainOptions();
 updateJarvisLiveBar();
}
$("jarvis-brain-select")?.addEventListener("change",e=>{
 const val=String(e.target?.value||"auto");
 jarvisSelectedBrain=["auto","gemini","openrouter"].includes(val)?val:"auto";
 try{localStorage.setItem("sera-jarvis-brain",jarvisSelectedBrain)}catch{}
});
$("jarvis-form")?.addEventListener("submit",e=>{
 e.preventDefault();
 window.SeraJarvisHud?.primeSpeech?.();
 sendJarvisMessage($("jarvis-input")?.value);
});
$("jarvis-quick-prompts")?.addEventListener("click",e=>{
 const btn=e.target.closest("[data-prompt-key]");
 if(!btn)return;
 window.SeraJarvisHud?.primeSpeech?.();
 sendJarvisMessage(t(btn.dataset.promptKey));
});
$("jarvis-clear-btn")?.addEventListener("click",()=>{
 jarvisHistory=[];
 window.SeraJarvisHud?.stopSpeaking?.();
 window.speechSynthesis?.cancel();
 renderJarvisMessages();
});
$("jarvis-search-toggle")?.addEventListener("click",()=>{
 jarvisSearchEnabled=!jarvisSearchEnabled;
 const btn=$("jarvis-search-toggle"),span=btn?.querySelector("span");
 btn?.classList.toggle("jarvis-toggle-active",jarvisSearchEnabled);
 if(span){
  span.dataset.i18n=jarvisSearchEnabled?"jarvisSearchOn":"jarvisSearchOff";
  span.textContent=t(span.dataset.i18n);
 }
});
$("jarvis-memory-form")?.addEventListener("submit",e=>{
 e.preventDefault();
 const note=$("jarvis-memory-text")?.value.trim();
 const category=$("jarvis-memory-category")?.value||"notes";
 if(!note)return;
 jarvisMemory.unshift({category,note:note.slice(0,300)});
 if(jarvisMemory.length>30)jarvisMemory=jarvisMemory.slice(0,30);
 saveJarvisMemoryStore();
 if($("jarvis-memory-text"))$("jarvis-memory-text").value="";
 renderJarvisMemory();
});
$("jarvis-routine-type")?.addEventListener("change",e=>{
 const tp=String(e.target?.value||"daily");
 if($("jarvis-routine-time"))$("jarvis-routine-time").hidden=tp==="interval";
 if($("jarvis-routine-weekday"))$("jarvis-routine-weekday").hidden=tp!=="weekly";
 if($("jarvis-routine-interval"))$("jarvis-routine-interval").hidden=tp!=="interval";
});
$("jarvis-routine-preset-btn")?.addEventListener("click",()=>{
 loadJarvisRoutines();
 const routine={
  id:"rtn_"+Date.now().toString(36),
  title:language==="en"?"Morning Business Briefing":"সকালের ব্যবসার ব্রিফিং",
  prompt:language==="en"?"Give today's sales, due, bKash/Nagad, and low-stock summary":"আজকের বিক্রি, বাকি, বিকাশ/নগদ ও কম স্টকের সারসংক্ষেপ দাও",
  scheduleType:"daily",
  time:"09:00",
  weekday:"fri",
  intervalMinutes:60,
  enabled:true,
  lastRunKey:"",
  lastRunAt:0,
  createdAt:new Date().toISOString()
 };
 jarvisRoutines.unshift(routine);
 saveJarvisRoutines();
 renderJarvisRoutines();
 ensureJarvisRoutineTicker();
});
$("jarvis-routine-form")?.addEventListener("submit",e=>{
 e.preventDefault();
 loadJarvisRoutines();
 const title=$("jarvis-routine-title")?.value.trim();
 const prompt=$("jarvis-routine-prompt")?.value.trim();
 if(!title||!prompt)return;
 const scheduleType=$("jarvis-routine-type")?.value||"daily";
 const time=$("jarvis-routine-time")?.value||"09:00";
 const weekday=normalizeRoutineWeekday($("jarvis-routine-weekday")?.value||"fri");
 const intervalMinutes=Math.max(5,Math.min(1440,Math.round(Number($("jarvis-routine-interval")?.value)||60)));
 jarvisRoutines.unshift({
  id:"rtn_"+Date.now().toString(36),
  title,prompt,scheduleType,time,weekday,intervalMinutes,
  enabled:true,lastRunKey:"",lastRunAt:0,createdAt:new Date().toISOString()
 });
 saveJarvisRoutines();
 renderJarvisRoutines();
 ensureJarvisRoutineTicker();
 if($("jarvis-routine-title"))$("jarvis-routine-title").value="";
 if($("jarvis-routine-prompt"))$("jarvis-routine-prompt").value="";
});
$("jarvis-bg-task-form")?.addEventListener("submit",e=>{
 e.preventDefault();
 const title=$("jarvis-bg-task-title")?.value.trim();
 const prompt=$("jarvis-bg-task-prompt")?.value.trim();
 if(!title||!prompt)return;
 enqueueJarvisBackgroundTask({title,prompt,useSearch:jarvisSearchEnabled});
 if($("jarvis-bg-task-title"))$("jarvis-bg-task-title").value="";
 if($("jarvis-bg-task-prompt"))$("jarvis-bg-task-prompt").value="";
});
$("jarvis-bg-clear-btn")?.addEventListener("click",()=>{
 loadJarvisBgTasks();
 jarvisBgTasks=jarvisBgTasks.filter(t=>t.status==="pending"||t.status==="running");
 saveJarvisBgTasks();
 renderJarvisBgTasks();
});
[$("jarvis-page-stage-close"),$("jarvis-hud-stage-close")].forEach(b=>b?.addEventListener("click",closeJarvisStage));
[$("jarvis-page-stage-copy"),$("jarvis-hud-stage-copy")].forEach(b=>b?.addEventListener("click",async()=>{
 if(!jarvisStageData?.content)return;
 await navigator.clipboard?.writeText(jarvisStageData.content).catch(()=>{});
 showToast(t("jarvisCopied"),"success",2000);
}));
[$("jarvis-page-stage-listen"),$("jarvis-hud-stage-listen")].forEach(b=>b?.addEventListener("click",()=>{
 if(!jarvisStageData?.content)return;
 window.SeraJarvisHud?.primeSpeech?.();
 speakJarvisText(jarvisStageData.content,true);
}));
loadJarvisRoutines();
loadJarvisBgTasks();
ensureJarvisRoutineTicker();
$("jarvis-attach-btn")?.addEventListener("click",()=>$("jarvis-file-input")?.click());
$("jarvis-file-remove")?.addEventListener("click",()=>{
 jarvisAttachment=null;
 if($("jarvis-file-input"))$("jarvis-file-input").value="";
 updateJarvisAttachmentChip();
});
$("jarvis-file-input")?.addEventListener("change",async e=>{
 const file=e.target.files?.[0];
 if(!file)return;
 if(file.size>6*1024*1024){
  alert(t("jarvisFileTooLarge"));
  e.target.value="";
  return;
 }
 const ext=file.name.split(".").pop()?.toLowerCase()||"";
 const isText=file.type.startsWith("text/")||["txt","md","csv","json","js","ts","py","html","css"].includes(ext);
 try{
  if(isText){
   const textContent=await file.text();
   jarvisAttachment={name:file.name,mimeType:file.type||"text/plain",textContent:textContent.slice(0,30000)};
  }else{
   const dataUrl=await convertBase64(file);
   const comma=String(dataUrl).indexOf(",");
   const dataBase64=comma>=0?String(dataUrl).slice(comma+1):"";
   jarvisAttachment={name:file.name,mimeType:file.type||"application/octet-stream",dataBase64};
  }
  updateJarvisAttachmentChip();
 }catch(err){
  alert(err?.message||"Could not read file");
 }
});
$("jarvis-tts-toggle")?.addEventListener("click",()=>{
 jarvisVoiceEnabled=!jarvisVoiceEnabled;
 try{localStorage.setItem("sera-jarvis-voice",jarvisVoiceEnabled?"1":"0")}catch{}
 syncJarvisVoiceBtnUi();
 if(jarvisVoiceEnabled)window.SeraJarvisHud?.primeSpeech?.();
 else{window.SeraJarvisHud?.stopSpeaking?.();window.speechSynthesis?.cancel()}
});
const setJarvisSettingsOpen=()=>{};
$("jarvis-open-hud-btn")?.addEventListener("click",async()=>{
 setJarvisSettingsOpen();
 await ensureFeatureScript("jarvis");
 window.SeraJarvisHud?.openHud?.();
});
["jarvis-camera-btn","jarvis-screen-btn","jarvis-pip-btn"].forEach(id=>{
 $(id)?.addEventListener("click",()=>setJarvisSettingsOpen());
});
$("jarvis-mic-btn")?.addEventListener("click",()=>{
 if(window.SeraJarvisHud?.toggleVoiceCapture){
  window.SeraJarvisHud.toggleVoiceCapture({targetInput:$("jarvis-input"),button:$("jarvis-mic-btn")});
  return;
 }
 const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!SpeechRecognition){alert(t("jarvisVoiceUnsupported"));return}
 const micBtn=$("jarvis-mic-btn");
 if(jarvisRecognition){
  jarvisRecognition.stop();
  jarvisRecognition=null;
  micBtn?.classList.remove("jarvis-mic-active");
  return;
 }
 const rec=new SpeechRecognition();
 rec.lang=language==="en"?"en-US":"bn-BD";
 rec.interimResults=false;
 rec.maxAlternatives=1;
 jarvisRecognition=rec;
 micBtn?.classList.add("jarvis-mic-active");
 rec.onresult=event=>{
  const transcript=event.results?.[0]?.[0]?.transcript;
  if(transcript&&$("jarvis-input")){
   $("jarvis-input").value=transcript;
   sendJarvisMessage(transcript,{forceVoice:true});
  }
 };
 rec.onend=()=>{jarvisRecognition=null;micBtn?.classList.remove("jarvis-mic-active")};
 rec.onerror=()=>{jarvisRecognition=null;micBtn?.classList.remove("jarvis-mic-active")};
 rec.start();
});

// Site Controls Banner & Admin Panel
function applySiteBanner(){
 const banner=$("site-notice-banner"),textEl=$("site-notice-banner-text");
 if(!banner||!textEl)return;
 const cfg=siteConfigState||{};
 banner.classList.remove("is-info","is-success","is-warning");
 if(cfg.maintenanceEnabled){
  banner.classList.add("is-warning");
  textEl.textContent=cfg.maintenanceMessage||t("adminMaintenanceDefault");
  banner.hidden=false;
  return;
 }
 if(cfg.noticeEnabled&&cfg.noticeText){
  const tone=["info","success","warning"].includes(cfg.noticeTone)?cfg.noticeTone:"info";
  banner.classList.add(`is-${tone}`);
  textEl.textContent=cfg.noticeText;
  banner.hidden=false;
  return;
 }
 banner.hidden=true;
 textEl.textContent="";
}
async function loadPublicSiteConfig(){
 try{
  const res=await fetch("/api/site-config");
  if(!res.ok)return;
  const data=await res.json();
  if(data&&data.settings){
   siteConfigState={...siteConfigState,...data.settings};
   applySiteBanner();
   if(typeof renderHelpCenter==="function")renderHelpCenter();
  }
 }catch{}
}
async function adminApi(path,opts={}){
 const headers={"x-requested-with":"fetch",...(opts.headers||{})};
 if(adminSessionToken)headers["x-admin-token"]=adminSessionToken;
 if(currentUser&&typeof currentUser.getIdToken==="function"){
  try{headers.authorization="Bearer "+await currentUser.getIdToken()}catch{}
 }
 const res=await fetch("/api/admin/"+path,{...opts,headers});
 const data=await res.json().catch(()=>({}));
 if(!res.ok){
  const err=new Error(data.error||"Request failed");
  err.status=res.status;
  throw err;
 }
 return data;
}
function setAdminAuthStatus(msg){
 const el=$("admin-auth-status");
 if(!el)return;
 el.hidden=!msg;
 el.textContent=msg||"";
}
function renderAdminBusinessStats(){
 const pEl=$("admin-biz-products"),sEl=$("admin-biz-sales"),prEl=$("admin-biz-profit"),dEl=$("admin-biz-due"),lowEl=$("admin-low-stock-list");
 if(!pEl)return;
 const totalSales=salesData.reduce((sum,s)=>sum+(+s.sellPrice||0),0);
 const totalProfit=salesData.reduce((sum,s)=>sum+(+s.profit||0),0);
 const totalDue=getDueLedgerTotalOutstanding();
 pEl.textContent=String(productsData.length);
 if(sEl)sEl.textContent="৳"+totalSales;
 if(prEl)prEl.textContent="৳"+totalProfit;
 if(dEl)dEl.textContent="৳"+totalDue;
 if(lowEl){
  const low=productsData.filter(p=>(+p.stock||0)<=5);
  lowEl.textContent=low.length
   ?low.slice(0,12).map(p=>`${p.name} (${+p.stock||0})`).join(" · ")
   :t("adminNoLowStock");
 }
}
function renderAdminOverview(data){
 if(!data)return;
 adminOverviewCache=data;
 const c=data.cloud||{},sys=data.system||{},st=data.settings||{};
 siteConfigState={...siteConfigState,...st};
 applySiteBanner();
 if($("admin-kpi-users"))$("admin-kpi-users").textContent=String((c.users||[]).length);
 if($("admin-kpi-folders"))$("admin-kpi-folders").textContent=`${c.totalFolders||0} Folders`;
 if($("admin-kpi-storage"))$("admin-kpi-storage").textContent=`${formatCloudBytes(c.usedBytes||0)} / 10 GB`;
 if($("admin-kpi-files"))$("admin-kpi-files").textContent=`${c.totalFiles||0} ${t("adminFilesLabel")}`;
 if($("admin-kpi-shares"))$("admin-kpi-shares").textContent=String(c.activeShares||0);
 if($("admin-kpi-uptime"))$("admin-kpi-uptime").textContent=`Uptime: ${Math.floor((sys.uptimeSeconds||0)/60)}m ${(sys.uptimeSeconds||0)%60}s`;
 if($("admin-kpi-services"))$("admin-kpi-services").textContent=sys.geminiConfigured?`Gemini: ${t("adminActive")}`:`Gemini: ${t("adminDisabled")}`;
 if($("admin-kpi-auth"))$("admin-kpi-auth").textContent=sys.firebaseConfigured?`Firebase: ${t("adminActive")}`:"Local Mode";

 if($("admin-notice-enabled"))$("admin-notice-enabled").checked=Boolean(st.noticeEnabled);
 if($("admin-notice-text"))$("admin-notice-text").value=st.noticeText||"";
 if($("admin-notice-tone"))$("admin-notice-tone").value=["info","success","warning"].includes(st.noticeTone)?st.noticeTone:"info";
 if($("admin-maintenance-enabled"))$("admin-maintenance-enabled").checked=Boolean(st.maintenanceEnabled);
 if($("admin-maintenance-msg"))$("admin-maintenance-msg").value=st.maintenanceMessage||"";
 if($("admin-enable-cloud"))$("admin-enable-cloud").checked=st.enableCloudUploads!==false;
 if($("admin-enable-ai"))$("admin-enable-ai").checked=st.enableAiAgents!==false;
 if($("admin-enable-online"))$("admin-enable-online").checked=st.enableOnlineCatalog!==false;
 if($("admin-require-mfa"))$("admin-require-mfa").checked=Boolean(st.requireAdminMfa);
 if($("admin-support-phone"))$("admin-support-phone").value=st.supportPhone||"";
 if($("admin-support-email"))$("admin-support-email").value=st.supportEmail||"";
 if($("admin-sub-enabled"))$("admin-sub-enabled").checked=st.subscriptionEnabled!==false;
 if($("admin-sub-trial-days"))$("admin-sub-trial-days").value=String(st.subscriptionTrialDays||7);
 if($("admin-sub-price"))$("admin-sub-price").value=String(st.subscriptionMonthlyPrice||st.subscriptionWeeklyPrice||200);
 if($("admin-sub-yearly-price"))$("admin-sub-yearly-price").value=String(st.subscriptionYearlyPrice||2000);
 if($("admin-sub-bkash"))$("admin-sub-bkash").value=st.subscriptionBkashNumber||"01626375270";
 if($("admin-sub-bkash-type"))$("admin-sub-bkash-type").value=["Personal","Merchant","Agent"].includes(st.subscriptionBkashType)?st.subscriptionBkashType:"Personal";
   if($("admin-passcode-change-wrap"))$("admin-passcode-change-wrap").hidden=Boolean(sys.envPasscodeConfigured);

 renderAdminBusinessStats();

 const usersEl=$("admin-cloud-users");
 if(usersEl){
  const users=c.users||[];
  usersEl.innerHTML=users.length
   ?`<table class="data-table"><thead><tr><th>${t("adminOwnerCol")}</th><th>${t("adminFilesLabel")}</th><th>${t("adminSizeCol")}</th><th>${t("date")}</th></tr></thead><tbody>${users.map(u=>`<tr><td>${escapeHtml(u.owner_uid)}</td><td>${u.files}</td><td>${formatCloudBytes(u.bytes||0)}</td><td>${formatDate(u.last_upload)}</td></tr>`).join("")}</tbody></table>`
   :`<p class="center">${t("noRecords")}</p>`;
 }

 const filesEl=$("admin-cloud-files");
 if(filesEl){
  const files=c.files||[];
  filesEl.innerHTML=files.length
   ?`<table class="data-table"><thead><tr><th>${t("fileName")}</th><th>${t("adminOwnerCol")}</th><th>${t("adminSizeCol")}</th><th>${t("date")}</th><th>${t("adminActionCol")}</th></tr></thead><tbody>${files.map(f=>`<tr><td>${escapeHtml(f.name)}${f.encryptedAtRest?' <span class="admin-alias-badge is-verified">AES-256</span>':""}</td><td>${escapeHtml(f.owner_uid)}</td><td>${formatCloudBytes(f.size||0)}</td><td>${formatDate(f.created_at)}</td><td><button type="button" class="small-btn danger admin-del-file-btn" data-file-id="${escapeHtml(f.id)}">${t("delete")}</button></td></tr>`).join("")}</tbody></table>`
   :`<p class="center">${t("noRecords")}</p>`;
 }

 const trashEl=$("admin-cloud-trash");
 if(trashEl){
  const trashed=c.trashedFiles||[];
  trashEl.innerHTML=trashed.length
   ?`<table class="data-table"><thead><tr><th>${t("fileName")}</th><th>${t("adminOwnerCol")}</th><th>${t("adminSizeCol")}</th><th>${t("date")}</th><th>${t("adminActionCol")}</th></tr></thead><tbody>${trashed.map(f=>`<tr><td>${escapeHtml(f.name)}</td><td>${escapeHtml(f.owner_uid)}</td><td>${formatCloudBytes(f.size||0)}</td><td>${formatDate(f.deletedAt)}</td><td><button type="button" class="small-btn success admin-restore-file-btn" data-file-id="${escapeHtml(f.id)}">${escapeHtml(t("adminRestoreBtn"))}</button> <button type="button" class="small-btn danger admin-purge-file-btn" data-file-id="${escapeHtml(f.id)}">${escapeHtml(t("adminPurgeBtn"))}</button></td></tr>`).join("")}</tbody></table>`
   :`<p class="center">${escapeHtml(t("cloudTrashEmpty"))}</p>`;
 }

 const sharesEl=$("admin-cloud-shares");
 if(sharesEl){
  const shares=c.shares||[];
  sharesEl.innerHTML=shares.length
   ?`<table class="data-table"><thead><tr><th>${t("fileName")}</th><th>${t("adminOwnerCol")}</th><th>${t("adminExpiryCol")}</th><th>${t("adminActionCol")}</th></tr></thead><tbody>${shares.map(s=>`<tr><td>${escapeHtml(s.fileName)}</td><td>${escapeHtml(s.owner_uid)}</td><td>${formatDate(s.expiresAt)}</td><td><button type="button" class="small-btn danger admin-revoke-share-btn" data-share-token="${escapeHtml(s.token)}">${t("adminRevokeBtn")}</button></td></tr>`).join("")}</tbody></table>`
   :`<p class="center">${t("adminNoShares")}</p>`;
 }

 const auditEl=$("admin-audit-list");
 if(auditEl){
  const logs=data.auditLogs||[];
  auditEl.innerHTML=logs.length
   ?`<table class="data-table"><thead><tr><th>${t("date")}</th><th>${t("adminActionCol")}</th><th>${t("name")}</th><th>${t("adminDetailsCol")}</th></tr></thead><tbody>${logs.map(l=>`<tr><td>${formatDate(l.createdAt)}</td><td>${escapeHtml(l.action)}</td><td>${escapeHtml(l.actor)}</td><td>${escapeHtml(l.details||"")}</td></tr>`).join("")}</tbody></table>`
   :`<p class="center">${t("adminNoLogs")}</p>`;
 }

 renderAdminSubscriptions(data.subscriptions||{});
 renderAdminCosmicDashboard(data);
 window.dispatchEvent(new CustomEvent("sera-admin-overview-loaded"));
}
function renderAdminAliases(report){
 lastAdminAliasReport=report||null;
 const sum=report?.summary||{};
 if($("admin-alias-total"))$("admin-alias-total").textContent=String(sum.totalAliases||0);
 if($("admin-alias-verified"))$("admin-alias-verified").textContent=String(sum.verifiedCount||0);
 if($("admin-alias-mfa"))$("admin-alias-mfa").textContent=String(sum.mfaCount||0);
 if($("admin-alias-flags"))$("admin-alias-flags").textContent=String(sum.flagCount||0);

 const flagsEl=$("admin-alias-flags-list");
 if(flagsEl){
  const flags=Array.isArray(report?.flags)?report.flags:[];
  flagsEl.innerHTML=flags.length
   ?flags.map(f=>`<div class="admin-biz-row"><span class="admin-alias-badge is-${f.severity==="critical"?"critical":"warning"}">${escapeHtml(f.code)}</span><span>${escapeHtml(f.message||f.target)}</span></div>`).join("")
   :`<p class="hint" style="margin:0">${escapeHtml(t("adminAliasNoFlags"))}</p>`;
 }

 const tblEl=$("admin-alias-table-list");
 if(tblEl){
  const rows=Array.isArray(report?.aliases)?report.aliases:[];
  tblEl.innerHTML=rows.length
   ?`<table class="data-table"><thead><tr><th>${t("adminAliasEmailCol")}</th><th>${t("adminAliasUidCol")}</th><th>${t("adminAliasProvidersCol")}</th><th>${t("adminAliasShopCol")}</th><th>${t("adminAliasStatusCol")}</th></tr></thead><tbody>${rows.map(r=>{
    const statusBadge=r.emailVerified?`<span class="admin-alias-badge is-verified">${escapeHtml(t("secVerifiedBadge"))}</span>`:`<span class="admin-alias-badge">${escapeHtml(r.mfaEnabled?"MFA":"Password")}</span>`;
    return`<tr><td>${escapeHtml(r.displayEmail||r.canonicalEmail)}</td><td><code>${escapeHtml(r.primaryUserId)}</code></td><td>${escapeHtml((r.providers||[]).join(", "))}</td><td>${escapeHtml(r.shopType||"-")}</td><td>${statusBadge}</td></tr>`;
   }).join("")}</tbody></table>`
   :`<p class="center">${t("noRecords")}</p>`;
 }
 renderAdminCosmicDashboard(adminOverviewCache);
}
function renderAdminSecurityOverview(sec){
 if(!sec)return;
 lastAdminSecurityOverview=sec;
 const m=sec.metrics||{},p=sec.posture||{};
 if($("admin-sec-blocked-count"))$("admin-sec-blocked-count").textContent=String(m.blockedIpsCount||0);
 if($("admin-sec-failed-count"))$("admin-sec-failed-count").textContent=String(m.failedAlerts24h||0);
 if($("admin-sec-waf-count"))$("admin-sec-waf-count").textContent=String(m.wafBlocked24h||0);
 if($("admin-sec-sessions-count"))$("admin-sec-sessions-count").textContent=String(sec.activeSessionsCount||0);
 const lockBadge=$("admin-sec-lockdown-badge"),lockBtn=$("admin-lockdown-btn");
 if(lockBadge){
  lockBadge.textContent=sec.lockdownMode?"LOCKDOWN ACTIVE":"NORMAL";
  lockBadge.className="admin-alias-badge"+(sec.lockdownMode?" is-critical":" is-verified");
 }
 if(lockBtn){
  lockBtn.dataset.enabled=sec.lockdownMode?"1":"0";
  const span=lockBtn.querySelector("span");
  if(span)span.textContent=sec.lockdownMode?t("adminSecLockdownDisable"):t("adminSecLockdownEnable");
 }
 const grid=$("admin-sec-posture-grid");
 if(grid){
  const check=(ok,lbl)=>`<li>${ok?"✅":"⚠️"} ${escapeHtml(lbl)}</li>`;
  grid.innerHTML=`
   <div class="security-posture-card"><strong>1. Frontend Security</strong><ul>${check(p.frontendSecurity?.cspHeaders,"CSP Headers")}${check(p.frontendSecurity?.xssSanitization,"XSS Protection")}${check(p.frontendSecurity?.csrfOriginCheck,"CSRF / Origin Check")}${check(p.frontendSecurity?.botProtection,"Bot Protection")}</ul></div>
   <div class="security-posture-card"><strong>2. Authentication Layer</strong><ul>${check(p.authentication?.emailPassword,"Email + Password")}${check(p.authentication?.googleOAuth,"Google OAuth")}${check(p.authentication?.emailVerification,"Email Verification")}${check(p.authentication?.mfaAndPasskeys,"MFA & Passkeys")}</ul></div>
   <div class="security-posture-card"><strong>3. API Security Gateway</strong><ul>${check(p.apiGateway?.tokenVerification,"Token Verification")}${check(p.apiGateway?.strictCors,"Strict CORS")}${check(p.apiGateway?.wafRequestValidation,"WAF Validation")}${check(p.apiGateway?.abuseDetection,"Rate Limit & Abuse")}</ul></div>
   <div class="security-posture-card"><strong>4. Data Protection Layer</strong><ul>${check(p.dataProtection?.userIsolation,"User Data Isolation")}${check(p.dataProtection?.parameterizedValidation,"Key & Input Sanitization")}${check(p.dataProtection?.encryptionAtRest,"AES-256-GCM Encryption")}</ul></div>
   <div class="security-posture-card"><strong>5. Monitoring & Recovery</strong><ul>${check(p.monitoringAndRecovery?.auditLogs,"Audit Trails")}${check(p.monitoringAndRecovery?.failedLoginAlerts,"Failed Login Alerts")}${check(p.monitoringAndRecovery?.ipBlocking,"IP Blocking")}${check(p.monitoringAndRecovery?.automatedBackups,"Automated Backups")}</ul></div>`;
 }
 const blockedEl=$("admin-blocked-ips-list");
 if(blockedEl){
  const ips=Array.isArray(sec.blockedIps)?sec.blockedIps:[];
  blockedEl.innerHTML=ips.length
   ?`<table class="data-table"><thead><tr><th>IP</th><th>${t("adminDetailsCol")}</th><th>${t("date")}</th><th>${t("adminActionCol")}</th></tr></thead><tbody>${ips.map(b=>`<tr><td><code>${escapeHtml(b.ip)}</code></td><td>${escapeHtml(b.reason||"-")}</td><td>${formatDate(b.blockedAt)}</td><td><button type="button" class="small-btn btn-secondary admin-unblock-ip-btn" data-ip="${escapeHtml(b.ip)}">${escapeHtml(t("adminSecUnblockBtn"))}</button></td></tr>`).join("")}</tbody></table>`
   :`<p class="hint" style="margin:0">${escapeHtml(t("adminSecNoBlocked"))}</p>`;
 }
 const evEl=$("admin-sec-events-list");
 if(evEl){
  const evs=Array.isArray(sec.events)?sec.events:[];
  evEl.innerHTML=evs.length
   ?`<table class="data-table"><thead><tr><th>${t("date")}</th><th>Severity</th><th>Type</th><th>IP / Actor</th><th>${t("adminDetailsCol")}</th></tr></thead><tbody>${evs.map(ev=>`<tr><td>${formatDate(ev.createdAt)}</td><td><span class="security-severity-badge is-${escapeHtml(ev.severity||"info")}">${escapeHtml(ev.severity||"info")}</span></td><td>${escapeHtml(ev.type)}</td><td><code>${escapeHtml(ev.ip||"")}</code> ${escapeHtml(ev.actor||"")}</td><td>${escapeHtml(ev.details||"")}</td></tr>`).join("")}</tbody></table>`
   :`<p class="hint" style="margin:0">${escapeHtml(t("adminSecNoEvents"))}</p>`;
 }
}
function renderAdminBackups(data){
 const meta=$("admin-backups-meta"),listEl=$("admin-backups-list");
 if(meta){
  meta.textContent=data?.encryptionAtRest?"🔒 AES-256-GCM Encrypted + Gzip Checksum (Auto-snapshot every 6h)":"📦 Gzip + SHA-256 Integrity Checksum (Set DATA_ENCRYPTION_KEY for AES-256 encryption)";
 }
 if(!listEl)return;
 const snaps=Array.isArray(data?.backups)?data.backups:[];
 listEl.innerHTML=snaps.length
  ?`<table class="data-table"><thead><tr><th>Snapshot ID</th><th>Trigger</th><th>${t("adminSizeCol")}</th><th>${t("date")}</th><th>${t("adminActionCol")}</th></tr></thead><tbody>${snaps.map(s=>`<tr><td><code>${escapeHtml(s.id)}</code></td><td>${escapeHtml(s.reason||"manual")}</td><td>${formatCloudBytes(s.sizeBytes||0)} (${s.fileCount||0} stores)</td><td>${formatDate(s.createdAt)}</td><td><button type="button" class="small-btn btn-secondary admin-backup-download-btn" data-backup-id="${escapeHtml(s.id)}">${escapeHtml(t("adminBackupDownloadBtn"))}</button> <button type="button" class="small-btn danger admin-backup-restore-btn" data-backup-id="${escapeHtml(s.id)}">${escapeHtml(t("adminBackupRestoreBtn"))}</button></td></tr>`).join("")}</tbody></table>`
  :`<p class="hint" style="margin:0">${escapeHtml(t("adminNoBackups"))}</p>`;
}
$("sec-account-reveal-btn")?.addEventListener("click",event=>{
 const box=$("settings-security-section"),btn=event.currentTarget;
 const reveal=box?.dataset.accountRevealed!=="1";
 if(box)box.dataset.accountRevealed=reveal?"1":"0";
 btn.textContent=reveal?"তথ্য লুকান":"তথ্য দেখুন";btn.setAttribute("aria-expanded",reveal?"true":"false");
 loadAccountSecurity();
});
let accountSecurityLoadPromise=null;
async function loadAccountSecurity(){
 if(accountSecurityLoadPromise)return accountSecurityLoadPromise;
 accountSecurityLoadPromise=loadAccountSecurityOnce().finally(()=>{accountSecurityLoadPromise=null;});
 return accountSecurityLoadPromise;
}
async function loadAccountSecurityOnce(){
 if(!currentUser||staticHostMode)return;
 const emailEl=$("sec-alias-email"),uidEl=$("sec-alias-uid"),verEl=$("sec-alias-verified"),provEl=$("sec-alias-providers");
 const mfaStat=$("sec-mfa-status"),mfaSetupBtn=$("sec-mfa-setup-btn"),mfaDisableBtn=$("sec-mfa-disable-btn");
 if(!emailEl)return;
 const secBox=$("settings-security-section");if(secBox)secBox.setAttribute("aria-busy","true");
 if(emailEl.textContent.trim()==="-"&&currentUser.email)emailEl.textContent=currentUser.email.slice(0,2)+"•••@"+(currentUser.email.split("@")[1]||"");
 if(uidEl&&uidEl.textContent.trim()==="-"&&currentUser.uid)uidEl.textContent=String(currentUser.uid).slice(0,4)+"••••"+String(currentUser.uid).slice(-4);
 try{
  const [secRes,evRes]=await Promise.all([
   fetch("/api/auth/account-security",{headers:await subAuthHeaders()}),
   fetch("/api/auth/security-events",{headers:await subAuthHeaders()}).catch(()=>null)
  ]);
  const data=await secRes.json().catch(()=>null);
  if(!secRes.ok||!data)return;
  const fullEmail=data.displayEmail||data.canonicalEmail||currentUser.email||"-";
  const fullUid=data.primaryUserId||currentUser.uid||"-";
  emailEl.dataset.fullValue=fullEmail;if(uidEl)uidEl.dataset.fullValue=fullUid;
  const revealed=$("settings-security-section")?.dataset.accountRevealed==="1";
  const maskEmail=v=>{const [a,b]=String(v).split("@");return b?`${a.slice(0,2)}•••@${b}`:"•••";};
  const maskUid=v=>String(v).length>8?`${String(v).slice(0,4)}••••${String(v).slice(-4)}`:"••••";
  emailEl.textContent=revealed?fullEmail:maskEmail(fullEmail);
  if(uidEl)uidEl.textContent=revealed?fullUid:maskUid(fullUid);
  if(verEl){
   verEl.textContent=data.emailVerified?t("secVerifiedBadge"):t("secUnverifiedBadge");
   verEl.className="admin-alias-badge"+(data.emailVerified?" is-verified":"");
  }
  if($("sec-email-verify-box"))$("sec-email-verify-box").hidden=Boolean(data.emailVerified);
  if(provEl)provEl.textContent=(data.providers||[]).join(" + ")||"-";
  accountMfaEnabled=Boolean(data.mfaEnabled);
  // Optional security nudge: at most once per 30 days, never a lockout.
  try{
   const hasPasskey=Array.isArray(data.passkeys)&&data.passkeys.length>0;
   const lastNudge=Number(localStorage.getItem("sera-security-nudge-at")||0);
   if(!data.mfaEnabled&&!hasPasskey&&Date.now()-lastNudge>30*24*60*60*1000&&document.body?.dataset?.entryStage==="app"){
    localStorage.setItem("sera-security-nudge-at",String(Date.now()));
    setTimeout(()=>showToast(language==="en"?"Tip: add a Passkey or MFA in Settings for stronger account security.":"পরামর্শ: অ্যাকাউন্ট আরও নিরাপদ করতে সেটিংস থেকে Passkey বা MFA চালু করুন।","info",6000),2500);
   }
  }catch{}
  if(mfaStat)mfaStat.textContent=data.mfaEnabled?t("secMfaOn"):t("secMfaOff");
  if(mfaSetupBtn)mfaSetupBtn.hidden=Boolean(data.mfaEnabled);
  if(mfaDisableBtn)mfaDisableBtn.hidden=!Boolean(data.mfaEnabled);
  if(typeof renderDashboardInsights==="function")renderDashboardInsights();

  const pkList=$("sec-passkeys-list");
  if(pkList){
   const keys=Array.isArray(data.passkeys)?data.passkeys:[];
   pkList.innerHTML=keys.length
    ?keys.map(k=>`<div class="sec-passkey-item"><div><strong>${escapeHtml(k.name||"Passkey")}</strong> <span class="hint">· ${formatDate(k.createdAt)}</span></div><button type="button" class="small-btn danger sec-del-passkey-btn" data-passkey-id="${escapeHtml(k.id)}">${escapeHtml(t("delete"))}</button></div>`).join("")
    :`<p class="hint" style="margin:4px 0 0">${escapeHtml(t("secPasskeyEmpty"))}</p>`;
  }

  const evData=evRes&&evRes.ok?await evRes.json().catch(()=>null):null;
  const actSum=$("sec-activity-summary"),actList=$("sec-activity-list");
  const alertCount=Number(evData?.failedAlerts??data.failedLoginAlerts24h??0);
  if(actSum){
   actSum.textContent=t("secFailedAlertsBadge").replace("{count}",String(alertCount));
   actSum.className="admin-alias-badge"+(alertCount>0?" is-warning":" is-verified");
  }
  if(actList){
   const seenEv=new Set();
   const evs=(Array.isArray(evData?.events)?evData.events:[]).filter(ev=>{
    const key=[ev.type,ev.details,ev.ip,Math.floor((Number(ev.createdAt)||0)/60000)].join("|");
    if(seenEv.has(key))return false;seenEv.add(key);return true;
   });
   const evLabel=type=>({LOGIN_SUCCESS:"সফল লগইন",FAILED_LOGIN:"ব্যর্থ লগইন চেষ্টা",FAILED_LOGIN_ALERT:"বারবার ব্যর্থ লগইন",ADMIN_LOGIN:"অ্যাডমিন লগইন",IP_UNBLOCKED:"IP ব্লক তোলা হয়েছে",ALL_SESSIONS_REVOKED:"সব সেশন বাতিল"}[type]||"নিরাপত্তা ঘটনা");
   const evDetails=d=>String(d||"").replace(/^Signed in via (.+)$/,"লগইন মাধ্যম: $1").replace(/^Unblocked IP .+$/,"IP ব্লক তোলা হয়েছে").replace(/^Revoked (\d+) active sessions$/,"$1টি সক্রিয় সেশন বাতিল করা হয়েছে");
   const maskIp=v=>{const s=String(v||"");const m=s.match(/^(\d+)\.(\d+)\./);return m?`${m[1]}.${m[2]}.•••.•••`:(s?"•••":"");};
   actList.innerHTML=evs.length
    ?evs.slice(0,10).map(ev=>`<div class="sec-activity-row"><div><span class="security-severity-badge is-${escapeHtml(ev.severity||"info")}">${escapeHtml(evLabel(ev.type))}</span> <span>${escapeHtml(evDetails(ev.details))}</span></div><span class="hint">${escapeHtml(ev.ipMasked||maskIp(ev.ip))} · ${formatDate(ev.createdAt)}</span></div>`).join("")
    :`<p class="hint" style="margin:4px 0 0">${escapeHtml(t("secActivityEmpty"))}</p>`;
  }
 }catch{}finally{if(secBox)secBox.removeAttribute("aria-busy");}
}
$("sec-email-req-btn")?.addEventListener("click",async e=>{
 const btn=e.currentTarget,statusEl=$("sec-status-msg");
 btn.disabled=true;
 if(statusEl)statusEl.textContent="";
 try{
  const res=await fetch("/api/auth/verify-email/request",{method:"POST",headers:await subAuthHeaders()});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(data.error||"Failed to request verification code");
  if(data.alreadyVerified){loadAccountSecurity();return}
  if($("sec-email-confirm-form"))$("sec-email-confirm-form").hidden=false;
  if(statusEl)statusEl.textContent=data.message||"";
  showToast(data.message||"Verification code created","info",3000);
 }catch(err){
  if(statusEl)statusEl.textContent=err.message;
 }finally{
  btn.disabled=false;
 }
});
$("sec-email-confirm-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 const statusEl=$("sec-status-msg"),code=$("sec-email-code")?.value?.trim()||"";
 if(statusEl)statusEl.textContent="";
 try{
  const res=await fetch("/api/auth/verify-email/confirm",{
   method:"POST",
   headers:await subAuthHeaders({"content-type":"application/json"}),
   body:JSON.stringify({code})
  });
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(data.error||"Verification failed");
  e.target.reset();
  if(statusEl)statusEl.textContent=t("secEmailVerifiedDone");
  showToast(t("secEmailVerifiedDone"),"success",2600);
  loadAccountSecurity();
 }catch(err){
  if(statusEl)statusEl.textContent=err.message;
 }
});
$("sec-passkey-add-btn")?.addEventListener("click",async e=>{
 const btn=e.currentTarget,statusEl=$("sec-status-msg");
 if(!window.PublicKeyCredential||!navigator.credentials?.create){
  if(statusEl)statusEl.textContent=t("authPasskeyMissing");
  return;
 }
 btn.disabled=true;
 if(statusEl)statusEl.textContent="";
 try{
  const optRes=await fetch("/api/auth/passkey/register-options",{method:"POST",headers:await subAuthHeaders()});
  const optData=await optRes.json().catch(()=>({}));
  if(!optRes.ok||!optData?.options)throw new Error(optData.error||"Passkey setup failed");
  const pubKey={
   ...optData.options,
   challenge:b64UrlToBuf(optData.options.challenge),
   user:{...optData.options.user,id:b64UrlToBuf(optData.options.user.id)},
   excludeCredentials:(optData.options.excludeCredentials||[]).map(c=>({...c,id:b64UrlToBuf(c.id)}))
  };
  const cred=await navigator.credentials.create({publicKey:pubKey});
  if(!cred)throw new Error("Passkey registration cancelled");
  const verRes=await fetch("/api/auth/passkey/register-verify",{
   method:"POST",
   headers:await subAuthHeaders({"content-type":"application/json"}),
   body:JSON.stringify({
    challengeId:optData.challengeId,
    name:navigator.platform||"Device Passkey",
    clientDataJSON:bufToB64Url(cred.response.clientDataJSON),
    attestationObject:bufToB64Url(cred.response.attestationObject)
   })
  });
  const verData=await verRes.json().catch(()=>({}));
  if(!verRes.ok)throw new Error(verData.error||"Could not verify passkey");
  showToast(t("secPasskeyAdded"),"success",2600);
  loadAccountSecurity();
 }catch(err){
  if(statusEl)statusEl.textContent=(err?.name==="SecurityError"||/invalid domain|registrable|rpId/i.test(String(err?.message||"")))
   ?(language==="en"?"Passkey does not work on this address. Use the official website (sera-business-hub.onrender.com).":"এই ঠিকানায় Passkey যোগ করা যাবে না। অফিসিয়াল ওয়েবসাইট (sera-business-hub.onrender.com) থেকে চেষ্টা করুন।")
   :(err?.name==="NotAllowedError"?(language==="en"?"Passkey setup was cancelled.":"Passkey যোগ করা বাতিল হয়েছে।"):err.message);
 }finally{
  btn.disabled=false;
 }
});
$("sec-set-password-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 const statusEl=$("sec-status-msg"),btn=$("sec-set-password-btn");
 if(statusEl)statusEl.textContent="";
 const newPassword=$("sec-new-password")?.value||"";
 if(btn)btn.disabled=true;
 try{
  const res=await fetch("/api/auth/set-password",{
   method:"POST",
   headers:await subAuthHeaders({"content-type":"application/json"}),
   body:JSON.stringify({newPassword})
  });
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(data.error||"Failed to save password");
  e.target.reset();
  if(statusEl)statusEl.textContent=t("secPasswordSaved");
  showToast(t("secPasswordSaved"),"success",2600);
  loadAccountSecurity();
 }catch(err){
  if(statusEl)statusEl.textContent=err.message;
 }finally{
  if(btn)btn.disabled=false;
 }
});
$("sec-mfa-setup-btn")?.addEventListener("click",async()=>{
 const statusEl=$("sec-status-msg");
 if(statusEl)statusEl.textContent="";
 try{
  const res=await fetch("/api/auth/mfa/setup",{method:"POST",headers:await subAuthHeaders()});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(data.error||"MFA setup failed");
  if($("sec-mfa-secret-code"))$("sec-mfa-secret-code").textContent=data.secret||"";
  if($("sec-mfa-setup-box"))$("sec-mfa-setup-box").hidden=false;
 }catch(err){
  if(statusEl)statusEl.textContent=err.message;
 }
});
$("sec-mfa-copy-btn")?.addEventListener("click",async()=>{
 const secret=$("sec-mfa-secret-code")?.textContent||"";
 if(!secret)return;
 try{await navigator.clipboard.writeText(secret);showToast(t("subCopied")+": "+secret,"success",2400);}catch{}
});
$("sec-mfa-verify-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 const statusEl=$("sec-status-msg"),code=$("sec-mfa-verify-code")?.value?.trim()||"";
 if(statusEl)statusEl.textContent="";
 try{
  const res=await fetch("/api/auth/mfa/enable",{
   method:"POST",
   headers:await subAuthHeaders({"content-type":"application/json"}),
   body:JSON.stringify({code})
  });
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(data.error||"Invalid MFA code");
  e.target.reset();
  if($("sec-mfa-setup-box"))$("sec-mfa-setup-box").hidden=true;
  loadAccountSecurity();
  showToast(t("secMfaOn"),"success",2600);
 }catch(err){
  if(statusEl)statusEl.textContent=err.message;
 }
});
$("sec-mfa-disable-btn")?.addEventListener("click",async()=>{
 const statusEl=$("sec-status-msg");
 if(statusEl)statusEl.textContent="";
 try{
  const code=window.prompt(language==="en"?"Enter the 6-digit authenticator code to turn MFA off:":"MFA বন্ধ করতে Authenticator অ্যাপের ৬ সংখ্যার কোডটি দিন:");
  if(!code)return;
  const res=await fetch("/api/auth/mfa/disable",{method:"POST",headers:await subAuthHeaders({"content-type":"application/json"}),body:JSON.stringify({code:code.trim()})});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(data.error||"Could not disable MFA");
  if($("sec-mfa-setup-box"))$("sec-mfa-setup-box").hidden=true;
  loadAccountSecurity();
 }catch(err){
  if(statusEl)statusEl.textContent=err.message;
 }
});
$("admin-aliases-reconcile-btn")?.addEventListener("click",async e=>{
 const btn=e.currentTarget;
 btn.disabled=true;
 try{
  const report=await adminApi("aliases/reconcile",{method:"POST"});
  renderAdminAliases(report);
  const overview=await adminApi("overview");
  renderAdminOverview(overview);
 }catch(err){
  alert(err.message);
 }finally{
  btn.disabled=false;
 }
});
async function loadAdminSecurityAndBackups(){
 const [secData,backupsData]=await Promise.all([
  adminApi("security/overview").catch(()=>null),
  adminApi("backups").catch(()=>null)
 ]);
 if(secData)renderAdminSecurityOverview(secData);
 if(backupsData)renderAdminBackups(backupsData);
}
async function loadAdminPanel(){
 if(!$("page-admin"))return;
 setAdminAuthStatus("");
 try{
  const status=await adminApi("status");
  adminPanelStatus=status;
  isAdminAuthorized=Boolean(status?.isAdminUser&&(status?.authenticated||status?.stepUpRequired));
  syncAdminNavVisibility();
  const authCard=$("admin-auth-card"),dash=$("admin-dashboard"),actions=$("admin-head-actions");
  if(status.isAdminUser&&status.authenticated){
   if(authCard)authCard.hidden=true;
   if(dash)dash.hidden=false;
   if(actions)actions.hidden=false;
   if($("admin-actor-label"))$("admin-actor-label").textContent=status.actor||"Admin";
   const [overview,aliasReport]=await Promise.all([adminApi("overview"),adminApi("aliases").catch(()=>null)]);
   renderAdminOverview(overview);
   if(aliasReport)renderAdminAliases(aliasReport);
   await loadAdminSecurityAndBackups();
   return;
  }
  if(status.isAdminUser&&status.stepUpRequired){
   if(dash)dash.hidden=true;
   if(actions)actions.hidden=true;
   if(authCard)authCard.hidden=false;
   if($("admin-setup-form"))$("admin-setup-form").hidden=!status.needsSetup;
   if($("admin-login-form"))$("admin-login-form").hidden=Boolean(status.needsSetup);
   if($("admin-login-totp"))$("admin-login-totp").hidden=!Boolean(status.hasTotpMfa);
   if($("admin-auth-heading"))$("admin-auth-heading").textContent=t(status.needsSetup?"adminSetupTitle":"adminLoginTitle");
   if($("admin-auth-desc"))$("admin-auth-desc").textContent=t(status.needsSetup?"adminSetupHint":"adminLoginHint");
   return;
  }
  if(dash)dash.hidden=true;
  if(actions)actions.hidden=true;
  if(authCard)authCard.hidden=true;
  if(activePageId==="admin")showPage("dashboard");
 }catch(err){
  isAdminAuthorized=false;
  syncAdminNavVisibility();
  setAdminAuthStatus(err.message);
 }
}
$("admin-setup-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 setAdminAuthStatus("");
 const pass=$("admin-setup-pass")?.value||"",confirmPass=$("admin-setup-confirm")?.value||"";
 if(pass.length<6){setAdminAuthStatus(t("adminPassTooShort"));return}
 if(pass!==confirmPass){setAdminAuthStatus(t("adminPassMismatch"));return}
 const btn=$("admin-setup-btn");
 if(btn)btn.disabled=true;
 try{
  const res=await fetch("/api/admin/setup",{method:"POST",headers:await subAuthHeaders({"content-type":"application/json"}),body:JSON.stringify({passcode:pass})});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(data.error||"Setup failed");
  adminSessionToken=data.token||"";
  e.target.reset();
  await loadAdminPanel();
 }catch(err){
  setAdminAuthStatus(err.message);
 }finally{
  if(btn)btn.disabled=false;
 }
});
$("admin-login-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 setAdminAuthStatus("");
 const pass=$("admin-login-pass")?.value||"";
 const totpCode=$("admin-login-totp")?.value?.trim()||"";
 const btn=$("admin-login-btn");
 if(btn)btn.disabled=true;
 try{
  const res=await fetch("/api/admin/login",{method:"POST",headers:await subAuthHeaders({"content-type":"application/json"}),body:JSON.stringify({passcode:pass,totpCode})});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(data.error||"Login failed");
  adminSessionToken=data.token||"";
  e.target.reset();
  await loadAdminPanel();
 }catch(err){
  setAdminAuthStatus(err.message);
 }finally{
  if(btn)btn.disabled=false;
 }
});
$("admin-firebase-unlock-btn")?.addEventListener("click",()=>{loadAdminPanel()});
$("admin-google-signin-btn")?.addEventListener("click",()=>triggerGoogleLogin(false));
$("admin-refresh-btn")?.addEventListener("click",()=>{loadAdminPanel()});
$("admin-lock-btn")?.addEventListener("click",async()=>{
 try{await adminApi("logout",{method:"POST"})}catch{}
 adminSessionToken="";adminOverviewCache=null;
 await loadAdminPanel();
});
$("admin-site-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 const statusEl=$("admin-settings-status");
 if(statusEl)statusEl.textContent="";
 try{
  const payload={
   noticeEnabled:Boolean($("admin-notice-enabled")?.checked),
   noticeText:$("admin-notice-text")?.value||"",
   noticeTone:$("admin-notice-tone")?.value||"info",
   maintenanceEnabled:Boolean($("admin-maintenance-enabled")?.checked),
   maintenanceMessage:$("admin-maintenance-msg")?.value||"",
   enableCloudUploads:Boolean($("admin-enable-cloud")?.checked),
   enableAiAgents:Boolean($("admin-enable-ai")?.checked),
   enableOnlineCatalog:Boolean($("admin-enable-online")?.checked),
   requireAdminMfa:Boolean($("admin-require-mfa")?.checked),
   supportPhone:$("admin-support-phone")?.value||"",
   supportEmail:$("admin-support-email")?.value||"",
   subscriptionEnabled:Boolean($("admin-sub-enabled")?.checked),
   subscriptionTrialDays:Math.max(1,Math.min(30,Number($("admin-sub-trial-days")?.value)||7)),
   subscriptionMonthlyPrice:Math.max(1,Math.min(50000,Number($("admin-sub-price")?.value)||200)),
   subscriptionYearlyPrice:Math.max(1,Math.min(500000,Number($("admin-sub-yearly-price")?.value)||2000)),
   subscriptionBkashNumber:$("admin-sub-bkash")?.value||"",
   subscriptionBkashType:$("admin-sub-bkash-type")?.value||"Personal",
  };
  const data=await adminApi("settings",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
  if(data.settings){
   siteConfigState={...siteConfigState,...data.settings};
   applySiteBanner();
  }
  if(statusEl)statusEl.textContent=t("adminSettingsSaved");
  const overview=await adminApi("overview");
  renderAdminOverview(overview);
  await loadSubscriptionStatus();
 }catch(err){
  if(statusEl)statusEl.textContent=err.message;
  if(err.status===403){adminSessionToken="";loadAdminPanel()}
 }
});
$("admin-passcode-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 const statusEl=$("admin-passcode-status"),newPasscode=$("admin-new-passcode")?.value||"";
 if(statusEl)statusEl.textContent="";
 if(newPasscode.length<6){if(statusEl)statusEl.textContent=t("adminPassTooShort");return}
 try{
  await adminApi("change-passcode",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({newPasscode})});
  e.target.reset();
  if(statusEl)statusEl.textContent=t("adminPassUpdated");
  const overview=await adminApi("overview");
  renderAdminOverview(overview);
 }catch(err){
  if(statusEl)statusEl.textContent=err.message;
 }
});
function triggerBlobDownload(blob,filename){
 const url=URL.createObjectURL(blob);
 const a=document.createElement("a");
 a.href=url;
 a.download=filename;
 a.style.display="none";
 document.body.appendChild(a);
 a.click();
 a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1500);
}
async function downloadProjectZip(triggerBtn){
 const zipBtns=[$("admin-head-zip-btn"),$("admin-export-zip-btn")].filter(Boolean);
 zipBtns.forEach(b=>{b.disabled=true});
 const statusEl=$("admin-passcode-status");
 if(statusEl)statusEl.textContent="";
 try{
  const headers={};
  if(adminSessionToken)headers["x-admin-token"]=adminSessionToken;
  if(currentUser&&typeof currentUser.getIdToken==="function"){
   try{headers.authorization="Bearer "+await currentUser.getIdToken()}catch{}
  }
  const res=await fetch("/api/admin/export-zip",{headers});
  if(!res.ok){
   const err=await res.json().catch(()=>({}));
   const error=new Error(err.error||"ZIP download failed");
   error.status=res.status;
   throw error;
  }
  const blob=await res.blob();
  triggerBlobDownload(blob,"sera-business-hub-complete.zip");
 }catch(err){
  if(statusEl)statusEl.textContent=err.message;
  if(err.status===403){adminSessionToken="";loadAdminPanel()}
 }finally{
  zipBtns.forEach(b=>{b.disabled=false});
  if(triggerBtn)triggerBtn.disabled=false;
 }
}
$("admin-head-zip-btn")?.addEventListener("click",e=>downloadProjectZip(e.currentTarget));
$("admin-export-zip-btn")?.addEventListener("click",e=>downloadProjectZip(e.currentTarget));
$("admin-export-backup-btn")?.addEventListener("click",()=>{
 const backup={
  exportedAt:new Date().toISOString(),
  businessName:$("business-name")?.value||"",
  shopPaymentSettings,
  siteConfigState,
  products:productsData,
  sales:salesData,
  modules:moduleData
 };
 const blob=new Blob([JSON.stringify(backup,null,2)],{type:"application/json"});
 triggerBlobDownload(blob,`sera_business_backup_${new Date().toISOString().slice(0,10)}.json`);
});
$("admin-lockdown-btn")?.addEventListener("click",async e=>{
 const btn=e.currentTarget,currentlyOn=btn.dataset.enabled==="1";
 btn.disabled=true;
 try{
  await adminApi("security/incident",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"toggle_lockdown",enabled:!currentlyOn})});
  await loadAdminSecurityAndBackups();
 }catch(err){alert(err.message)}finally{btn.disabled=false}
});
$("admin-revoke-sessions-btn")?.addEventListener("click",async e=>{
 if(!(await showConfirmDialog(t("adminSecRevokeAll")+"?",{danger:true})))return;
 const btn=e.currentTarget;btn.disabled=true;
 try{
  const res=await adminApi("security/incident",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"revoke_all_sessions"})});
  showToast(`Revoked ${res.revokedCount||0} sessions`,"success",2600);
  await loadAdminSecurityAndBackups();
 }catch(err){alert(err.message)}finally{btn.disabled=false}
});
$("admin-clear-alerts-btn")?.addEventListener("click",async e=>{
 const btn=e.currentTarget;btn.disabled=true;
 try{
  await adminApi("security/incident",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"clear_alerts"})});
  await loadAdminSecurityAndBackups();
 }catch(err){alert(err.message)}finally{btn.disabled=false}
});
$("admin-block-ip-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 const ip=$("admin-block-ip-input")?.value?.trim()||"",reason=$("admin-block-ip-reason")?.value?.trim()||"";
 if(!ip)return;
 try{
  await adminApi("security/incident",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"block_ip",ip,reason})});
  e.target.reset();
  await loadAdminSecurityAndBackups();
 }catch(err){alert(err.message)}
});
$("admin-backup-create-btn")?.addEventListener("click",async e=>{
 const btn=e.currentTarget;btn.disabled=true;
 try{
  const data=await adminApi("backups",{method:"POST"});
  renderAdminBackups(data);
  showToast(t("adminBackupCreatedMsg"),"success",2600);
 }catch(err){alert(err.message)}finally{btn.disabled=false}
});
document.addEventListener("click",async e=>{
 const delPasskeyBtn=e.target.closest(".sec-del-passkey-btn");
 if(delPasskeyBtn){
  const pkId=delPasskeyBtn.dataset.passkeyId;
  if(!pkId)return;
  try{
   const res=await fetch("/api/auth/passkey/"+encodeURIComponent(pkId),{method:"DELETE",headers:await subAuthHeaders()});
   if(!res.ok)throw new Error("Could not remove passkey");
   showToast(t("secPasskeyRemoved"),"success",2400);
   loadAccountSecurity();
  }catch(err){alert(err.message)}
  return;
 }
 const fileBtn=e.target.closest(".admin-del-file-btn");
 if(fileBtn){
  const fileId=fileBtn.dataset.fileId;
  if(!fileId||!(await showConfirmDialog(t("adminDeleteFileConfirm"),{danger:true})))return;
  try{
   await adminApi("cloud/files/"+encodeURIComponent(fileId),{method:"DELETE"});
   const overview=await adminApi("overview");
   renderAdminOverview(overview);
  }catch(err){alert(err.message)}
  return;
 }
 const restoreFileBtn=e.target.closest(".admin-restore-file-btn");
 if(restoreFileBtn){
  const fileId=restoreFileBtn.dataset.fileId;
  if(!fileId)return;
  try{
   await adminApi("cloud/files/"+encodeURIComponent(fileId)+"/restore",{method:"POST"});
   showToast(t("cloudRestoredDone"),"success",2400);
   const overview=await adminApi("overview");
   renderAdminOverview(overview);
  }catch(err){alert(err.message)}
  return;
 }
 const purgeFileBtn=e.target.closest(".admin-purge-file-btn");
 if(purgeFileBtn){
  const fileId=purgeFileBtn.dataset.fileId;
  if(!fileId||!(await showConfirmDialog(t("cloudPurgeConfirm"),{danger:true})))return;
  try{
   await adminApi("cloud/files/"+encodeURIComponent(fileId)+"/purge",{method:"DELETE"});
   const overview=await adminApi("overview");
   renderAdminOverview(overview);
  }catch(err){alert(err.message)}
  return;
 }
 const unblockIpBtn=e.target.closest(".admin-unblock-ip-btn");
 if(unblockIpBtn){
  const ip=unblockIpBtn.dataset.ip;
  if(!ip)return;
  try{
   await adminApi("security/incident",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"unblock_ip",ip})});
   await loadAdminSecurityAndBackups();
  }catch(err){alert(err.message)}
  return;
 }
 const dlBackupBtn=e.target.closest(".admin-backup-download-btn");
 if(dlBackupBtn){
  const bId=dlBackupBtn.dataset.backupId;
  if(!bId)return;
  try{
   const res=await fetch("/api/admin/backups/"+encodeURIComponent(bId)+"/download",{headers:await subAuthHeaders()});
   if(!res.ok)throw new Error("Download failed");
   const blob=await res.blob();
   triggerBlobDownload(blob,bId);
  }catch(err){alert(err.message)}
  return;
 }
 const restoreBackupBtn=e.target.closest(".admin-backup-restore-btn");
 if(restoreBackupBtn){
  const bId=restoreBackupBtn.dataset.backupId;
  if(!bId||!(await showConfirmDialog(t("adminBackupRestoreConfirm"),{danger:true})))return;
  try{
   const res=await adminApi("backups/"+encodeURIComponent(bId)+"/restore",{method:"POST"});
   renderAdminBackups(res);
   showToast(t("adminBackupRestoredMsg"),"success",2800);
   await loadAdminPanel();
  }catch(err){alert(err.message)}
  return;
 }
 const shareBtn=e.target.closest(".admin-revoke-share-btn");
 if(shareBtn){
  const token=shareBtn.dataset.shareToken;
  if(!token||!(await showConfirmDialog(t("adminRevokeShareConfirm"),{danger:true})))return;
  try{
   await adminApi("cloud/shares/"+encodeURIComponent(token),{method:"DELETE"});
   const overview=await adminApi("overview");
   renderAdminOverview(overview);
  }catch(err){alert(err.message)}
  return;
 }
 const grantBtn=e.target.closest(".admin-sub-grant-btn");
 if(grantBtn){
  const uid=grantBtn.dataset.uid;
  if(!uid)return;
  try{
   await adminApi("subscription/grant",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({uid,days:30})});
   showToast(t("subGrantDone"),"success",2600);
   const overview=await adminApi("overview");
   renderAdminOverview(overview);
   loadSubscriptionStatus();
  }catch(err){alert(err.message)}
  return;
 }
 const reviewSubBtn=e.target.closest(".admin-sub-review-btn");
 if(reviewSubBtn){
  const paymentId=reviewSubBtn.dataset.paymentId,action=reviewSubBtn.dataset.action;
  if(!paymentId||!action)return;
  reviewSubBtn.disabled=true;
  try{
   await adminApi("subscription/review",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({paymentId,action})});
   showToast(action==="approve"?t("subBadgeApproved"):t("subBadgeRejected"),"success",2600);
   const overview=await adminApi("overview");
   renderAdminOverview(overview);
   loadSubscriptionStatus();
  }catch(err){alert(err.message);reviewSubBtn.disabled=false}
  return;
 }
 const revokeSubBtn=e.target.closest(".admin-sub-revoke-btn");
 if(revokeSubBtn){
  const paymentId=revokeSubBtn.dataset.paymentId;
  if(!paymentId||!(await showConfirmDialog(t("subRevokeConfirm"),{danger:true})))return;
  try{
   await adminApi("subscription/revoke",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({paymentId})});
   showToast(t("subRevokedDone"),"success",2600);
   const overview=await adminApi("overview");
   renderAdminOverview(overview);
   loadSubscriptionStatus();
  }catch(err){alert(err.message)}
 }
});

// Subscription: 7-day trial, then ৳200/month bKash manual approval

async function subAuthHeaders(extra={}){
 if(!currentUser?.getIdToken&&isWorkspaceMode()&&workspaceSessionToken&&workspaceAccessExpiresAt>0&&workspaceAccessExpiresAt-Date.now()<60000){
  await refreshWorkspaceAccessToken();
 }
 const headers={"x-requested-with":"fetch",...extra};
 if(adminSessionToken)headers["x-admin-token"]=adminSessionToken;
 if(currentUser&&typeof currentUser.getIdToken==="function"){
  try{headers.authorization="Bearer "+await currentUser.getIdToken()}catch{}
 }else if(workspaceSessionToken){
  headers.authorization="Bearer "+workspaceSessionToken;
 }
 return headers;
}

function subFormatDate(ts){
 if(!ts)return"-";
 try{
  return new Date(ts).toLocaleDateString(language==="en"?"en-GB":"bn-BD",{day:"numeric",month:"short",year:"numeric"});
 }catch{return"-"}
}

function subStatusHeadline(){
 const s=subscriptionState,p=s.plan||{trialDays:7,monthlyPrice:200};
 const price=p.monthlyPrice||p.weeklyPrice||200;
 if(s.pendingPayment)return t("subPendingNote");
 if(s.renewalDue)return t("subRenewalDue").replace("{days}",String(s.daysLeft||1)).replace("{price}",String(price));
 if(s.state==="admin")return t("subStatusAdmin");
 if(s.state==="free")return t("subStatusFree");
 if(s.state==="paid")return t("subStatusPaid").replace("{days}",String(s.daysLeft||1)).replace("{date}",subFormatDate(s.paidUntil));
 if(s.state==="trial")return t("subStatusTrial").replace("{days}",String(s.daysLeft||1)).replace("{date}",subFormatDate(s.trialEndsAt));
 if(s.state==="expired")return t("subStatusExpired").replace("{price}",String(p.monthlyPrice||p.weeklyPrice||200));
 return t("subStatusGuest").replace("{trialDays}",String(p.trialDays||7)).replace("{price}",String(p.monthlyPrice||p.weeklyPrice||200)).replace("{yearlyPrice}",String(p.yearlyPrice||2000));
}

function renderSubReceiverBox(){
 const labelEl=$("sub-receiver-label"),copyBtn=$("sub-copy-receiver-btn");
 if(!labelEl)return;
 const p=subscriptionState.plan||{};
 selectedSubMethod="bkash";
 const num=p.bkashNumber||"01626375270";
 const type=p.bkashType||"Personal";
 const methodLabel="bKash";
 if(num){
  labelEl.textContent=`${t("subReceiverPrefix").replace("{method}",methodLabel).replace("{type}",type)} ${num}`;
  if(copyBtn){
   copyBtn.hidden=false;
   copyBtn.dataset.copyNumber=num;
  }
 }else{
  labelEl.textContent=t("subReceiverMissing").replace("{method}",methodLabel);
  if(copyBtn){
   copyBtn.hidden=true;
   copyBtn.dataset.copyNumber="";
  }
 }
}

function renderSubHistory(){
 const wrap=$("sub-history-wrap"),list=$("sub-history-list");
 if(!wrap||!list)return;
 const payments=Array.isArray(subscriptionState.payments)?subscriptionState.payments:[];
 if(!payments.length){
  wrap.hidden=true;
  list.replaceChildren();
  return;
 }
 wrap.hidden=false;
 list.replaceChildren();
 payments.forEach(p=>{
  const row=document.createElement("div");
  row.className="sub-history-row";
  const left=document.createElement("div");
  const title=document.createElement("strong");
  title.textContent=`bKash · ৳${p.amount||0} (${p.months||p.weeks||1} ${language==="en"?"month":"মাস"}${p.planType==="yearly"||Number(p.months)===12?(language==="en"?" · yearly, 2 months free":" · বার্ষিক, ২ মাস ফ্রি"):""})`;
  const meta=document.createElement("div");
  meta.className="hint";
  meta.style.margin="2px 0 0";
  meta.textContent=`${p.trxId||""} · ${p.senderPhone||""} · ${subFormatDate(p.createdAt)}`;
  left.append(title,meta);
  const badge=document.createElement("span");
  badge.className=`agent-tx-type-badge ${p.status==="approved"||p.status==="active"?"is-cashin":"is-cashout"}`;
  badge.textContent=p.status==="pending"?t("subBadgePending"):p.status==="rejected"?t("subBadgeRejected"):p.status==="revoked"?t("subBadgeRevoked"):t("subBadgeApproved");
  row.append(left,badge);
  list.appendChild(row);
 });
}

function renderSubscriptionUi(){
 const pill=$("sub-status-pill"),pillText=$("sub-status-pill-text");
 const s=subscriptionState,p=s.plan||{trialDays:7,monthlyPrice:200};
 if(pill&&pillText){
  pill.hidden=false;
  pill.classList.remove("is-paid","is-expired");
  if(s.state==="admin"){
   pillText.textContent=t("subPillAdmin");
   pill.classList.add("is-paid");
  }else if(s.state==="free"){
   pillText.textContent=t("subPillFree");
   pill.classList.add("is-paid");
  }else if(s.state==="paid"){
   pillText.textContent=t("subPillPaid").replace("{days}",String(s.daysLeft||1));
   pill.classList.add("is-paid");
  }else if(s.state==="trial"){
   pillText.textContent=t("subPillTrial").replace("{days}",String(s.daysLeft||1));
  }else if(s.state==="expired"){
   pillText.textContent=t("subPillExpired");
   pill.classList.add("is-expired");
  }else{
   pillText.textContent=t("subPillGuest");
  }
 }
 const mobSubBtn=$("mobile-drawer-sub-btn"),mobSubText=$("mobile-drawer-sub-text");
 if(mobSubBtn&&mobSubText&&pillText){
  mobSubBtn.hidden=false;
  mobSubText.textContent=pillText.textContent;
 }
 const sidePlanCard=$("sidebar-plan-card"),sidePlanTxt=$("sidebar-plan-status-text");
 if(sidePlanCard&&sidePlanTxt){
  sidePlanCard.classList.toggle("is-expired",s.state==="expired");
  sidePlanCard.classList.toggle("is-trial",s.state==="trial"||s.state==="guest");
  const sidePlanTitle=sidePlanCard.querySelector(".sidebar-plan-copy strong");
  if(sidePlanTitle){
   sidePlanTitle.textContent=s.state==="free"
    ?(language==="en"?"Premium Plan":"প্রিমিয়াম প্ল্যান")
    :t("premiumPlanTitle");
  }
  if(s.state==="free")sidePlanTxt.textContent=language==="en"?"7-day trial · ৳200/mo or ৳2,000/yr":"৭ দিন ফ্রি · মাসে ৳২০০ / বছরে ৳২,০০০";
  else if(s.state==="paid"||s.state==="admin")sidePlanTxt.textContent=t("subActiveLabel");
  else if(s.state==="expired")sidePlanTxt.textContent=t("subExpiredLabel");
  else sidePlanTxt.textContent=pillText?pillText.textContent:t("subTrialLabel");
 }

 const weeksSel=$("sub-weeks-select");
 if(weeksSel){
  const price=Number(p.monthlyPrice||p.weeklyPrice)||200;
  const curVal=weeksSel.value||"1";
  weeksSel.replaceChildren();
  [1,2,3].forEach(w=>{
   const opt=document.createElement("option");
   opt.value=String(w);
   opt.textContent=t("subWeekOption")
    .replace("{weeks}",String(w))
    .replace("{days}",String(w*30))
    .replace("{amount}",String(w*price));
   weeksSel.appendChild(opt);
  });
  const yearlyOpt=document.createElement("option");
  yearlyOpt.value="yearly";
  yearlyOpt.textContent=t("subYearlyOption").replace("{amount}",String(Number(p.yearlyPrice)||2000));
  weeksSel.appendChild(yearlyOpt);
  if(["1","2","3","yearly"].includes(curVal))weeksSel.value=curVal;
 }

 const statusEl=$("sub-modal-status-text");
 if(statusEl)statusEl.textContent=subStatusHeadline();
 const closeBtn=$("sub-modal-close");
 if(closeBtn)closeBtn.hidden=Boolean(s.locked);
 const lockedActions=$("sub-locked-actions");
 if(lockedActions)lockedActions.hidden=!s.locked;

 const subModal=$("sub-pay-modal");
 const isProductCheckout=subModal?.dataset?.checkoutType==="product";
 const hidePaidPanes=false;
 const headlineEl=subModal?.querySelector(".sub-plan-banner-copy strong");
 if(headlineEl){
  headlineEl.textContent=hidePaidPanes
   ?t("subPlanHeadline")
   :t("subPlanHeadline");
 }
 const titleEl=$("sub-modal-title");
 if(titleEl){
  titleEl.textContent=hidePaidPanes
   ?t("subModalTitle")
   :(isProductCheckout?(language==="en"?"Order Payment Checkout":"অর্ডার পেমেন্ট চেকআউট"):t("subModalTitle"));
 }
 const modeSwitch=subModal?.querySelector(".pg-mode-switch");
 const methodTabs=subModal?.querySelector(".sub-method-tabs");
 const officialPane=$("pg-official-checkout-pane");
 const manualPane=$("pg-manual-checkout-pane");
 if(!isProductCheckout){
  // Subscription payment is bKash Send Money + manual admin approval only.
  selectedSubMethod="bkash";
  if(modeSwitch)modeSwitch.hidden=true;
  if(methodTabs)methodTabs.hidden=true;
  if(officialPane)officialPane.hidden=true;
  if(manualPane)manualPane.hidden=false;
 }else{
  if(modeSwitch)modeSwitch.hidden=false;
  if(methodTabs)methodTabs.hidden=false;
  if(officialPane&&manualPane&&officialPane.hidden&&manualPane.hidden){
   officialPane.hidden=false;
  }
 }

 renderSubReceiverBox();
 renderSubHistory();
}

function selectSubMethod(method){
 const isProductCheckout=$("sub-pay-modal")?.dataset?.checkoutType==="product";
 selectedSubMethod=isProductCheckout&&method==="nagad"?"nagad":"bkash";
 $("sub-method-bkash")?.classList.toggle("active",selectedSubMethod==="bkash");
 $("sub-method-nagad")?.classList.toggle("active",selectedSubMethod==="nagad");
 renderSubReceiverBox();
}

function openSubPayModal(forceLock=false){
 ensureFeatureScript("payment");
 const m=$("sub-pay-modal");
 if(!m)return;
 if(!forceLock&&m.dataset.checkoutType!=="product")m.dataset.checkoutType="subscription";
 const errEl=$("sub-pay-error");
 if(errEl&&!forceLock){errEl.hidden=true;errEl.textContent=""}
 renderSubscriptionUi();
 m.style.display="flex";
}

function closeSubPayModal(){
 if(subscriptionState.locked)return;
 const m=$("sub-pay-modal");
 if(m)m.style.display="none";
}

function applySubscriptionState(sub,openModalIfLocked=false){
 if(!sub||typeof sub!=="object")return;
 subscriptionState=sub;
 const nextSubAdmin=Boolean(currentUser&&!currentUser.workspaceAuth&&currentUser.emailVerified!==false&&sub.isAdmin);
 if(nextSubAdmin&&!isAdminAuthorized){
  isAdminAuthorized=true;
  syncAdminNavVisibility();
 }
 renderSubscriptionUi();
 const subAdminBtn=$("sub-open-admin-btn");
 if(subAdminBtn)subAdminBtn.hidden=!isAdminMenuVisible();
 const onAdminPage=$("page-admin")?.classList.contains("active");
 if(subscriptionState.locked&&currentUser){
  if(!onAdminPage&&(openModalIfLocked||$("sub-pay-modal")?.style.display==="flex")){
   openSubPayModal(true);
  }
 }else if(!subscriptionState.locked&&openModalIfLocked===false){
  closeSubPayModal();
 }
}

async function loadSubscriptionStatus(){
 try{
  const res=await fetch("/api/subscription/status",{headers:await subAuthHeaders()});
  const data=await res.json().catch(()=>null);
  if(res.ok&&data&&data.subscription){
   applySubscriptionState(data.subscription,Boolean(currentUser&&data.subscription.locked));
  }
 }catch{}
}

function renderAdminSubscriptions(sub){
 const now=Date.now();
 if($("admin-sub-revenue"))$("admin-sub-revenue").textContent="৳"+(sub.totalRevenue||0);
 if($("admin-sub-paid"))$("admin-sub-paid").textContent=String(sub.activePaidCount||0);
 if($("admin-sub-trial"))$("admin-sub-trial").textContent=String(sub.activeTrialCount||0);
 if($("admin-sub-expired"))$("admin-sub-expired").textContent=String(sub.expiredCount||0);

 const payEl=$("admin-sub-payments-list");
 if(payEl){
  const payments=(Array.isArray(sub.payments)?sub.payments:[]).slice().sort((a,b)=>((a.status==="pending"?0:1)-(b.status==="pending"?0:1))||((b.createdAt||0)-(a.createdAt||0)));
  payEl.innerHTML=payments.length
   ?`<table class="data-table"><thead><tr><th>${t("date")}</th><th>${t("subColUser")}</th><th>${t("subColMethod")}</th><th>${t("subColPhone")}</th><th>TrxID</th><th>${t("subColAmount")}</th><th>${t("subColStatus")}</th><th>${t("adminActionCol")}</th></tr></thead><tbody>${payments.map(p=>{
    const statusLabel=p.status==="pending"?t("subBadgePending"):p.status==="rejected"?t("subBadgeRejected"):p.status==="revoked"?t("subBadgeRevoked"):t("subBadgeApproved");
    const actionBtn=p.status==="pending"
     ?`<button type="button" class="small-btn success admin-sub-review-btn" data-action="approve" data-payment-id="${escapeHtml(p.id)}">${escapeHtml(t("subApproveBtn"))}</button> <button type="button" class="small-btn danger admin-sub-review-btn" data-action="reject" data-payment-id="${escapeHtml(p.id)}">${escapeHtml(t("subRejectBtn"))}</button>`
     :(p.status==="approved"||p.status==="active")?`<button type="button" class="small-btn danger admin-sub-revoke-btn" data-payment-id="${escapeHtml(p.id)}">${escapeHtml(t("subRevokeBtn"))}</button>`:"-";
    return `<tr><td>${formatDate(p.createdAt)}</td><td>${escapeHtml(p.name||p.email||p.uid)}</td><td>bKash</td><td>${escapeHtml(p.senderPhone||"")}</td><td><code>${escapeHtml(p.trxId||"")}</code></td><td>৳${Number(p.amount)||0} (${Number(p.months||p.weeks)||1} ${language==="en"?"mo":"মাস"}${p.planType==="yearly"||Number(p.months)===12?(language==="en"?" · yearly":" · বার্ষিক"):""})</td><td>${escapeHtml(statusLabel)}</td><td>${actionBtn}</td></tr>`;
   }).join("")}</tbody></table>`
   :`<p class="center">${t("noTransactions")}</p>`;
 }

 const accEl=$("admin-sub-accounts-list");
 if(accEl){
  const accounts=Array.isArray(sub.accounts)?sub.accounts:[];
  accEl.innerHTML=accounts.length
   ?`<table class="data-table"><thead><tr><th>${t("subColUser")}</th><th>${t("subColStatus")}</th><th>${t("subColExpires")}</th><th>${t("adminActionCol")}</th></tr></thead><tbody>${accounts.map(a=>{
    const paidUntil=Number(a.paidUntil)||0,trialEndsAt=Number(a.trialEndsAt)||0;
    const isPaid=paidUntil>now,isTrial=!isPaid&&trialEndsAt>now;
    const badge=isPaid?t("subBadgePaid"):isTrial?t("subBadgeTrial"):t("subBadgeExpired");
    const expires=Math.max(paidUntil,trialEndsAt);
    return `<tr><td>${escapeHtml(a.name||a.email||a.uid)}</td><td>${escapeHtml(badge)}</td><td>${formatDate(expires)}</td><td><button type="button" class="small-btn success admin-sub-grant-btn" data-uid="${escapeHtml(a.uid)}">${escapeHtml(t("subGrantBtn"))}</button></td></tr>`;
   }).join("")}</tbody></table>`
   :`<p class="center">${t("noRecords")}</p>`;
 }
}

$("sub-status-pill")?.addEventListener("click",()=>openSubPayModal(false));
$("sub-modal-close")?.addEventListener("click",closeSubPayModal);
$("sub-pay-modal")?.addEventListener("click",e=>{if(e.target===$("sub-pay-modal")&&!subscriptionState.locked)closeSubPayModal()});
$("sub-method-bkash")?.addEventListener("click",()=>selectSubMethod("bkash"));
$("sub-method-nagad")?.addEventListener("click",()=>selectSubMethod("nagad"));
$("sub-copy-receiver-btn")?.addEventListener("click",async e=>{
 const num=e.currentTarget?.dataset?.copyNumber;
 if(!num)return;
 try{
  await navigator.clipboard.writeText(num);
  showToast(`${t("subCopied")}: ${num}`,"success",2400);
 }catch{
  showToast(num,"info",2600);
 }
});
$("sub-switch-account-btn")?.addEventListener("click",()=>{
 subscriptionState.locked=false;
 closeSubPayModal();
 logoutBtn?.click();
});
$("sub-open-admin-btn")?.addEventListener("click",()=>{
 const m=$("sub-pay-modal");
 if(m)m.style.display="none";
 showPage("admin");
});
$("sub-pay-form")?.addEventListener("submit",async e=>{
 e.preventDefault();
 if($("sub-pay-modal")?.dataset?.checkoutType==="product"){
  showToast(language==="en"?"Manual TrxID is only for subscription. Use official gateway checkout for product orders.":"ম্যানুয়াল TrxID শুধু সাবস্ক্রিপশনের জন্য। পণ্যের অর্ডারে অফিসিয়াল গেটওয়ে চেকআউট ব্যবহার করুন।","warning",4500);
  return;
 }
 const errEl=$("sub-pay-error");
 if(errEl){errEl.hidden=true;errEl.textContent=""}
 if(!currentUser){
  showToast(t("loginRequired"),"warning");
  closeSubPayModal();
  openAuthModal("login");
  return;
 }
 const selectedPlan=$("sub-weeks-select")?.value||"1";
 const planType=selectedPlan==="yearly"?"yearly":"monthly";
 const months=planType==="yearly"?12:Math.max(1,Number(selectedPlan)||1);
 const senderPhone=$("sub-sender-phone")?.value?.trim()||"";
 const trxId=$("sub-trx-id")?.value?.trim()||"";
 const btn=$("sub-pay-submit");
 if(btn)btn.disabled=true;
 try{
  const res=await fetch("/api/subscription/pay",{
   method:"POST",
   headers:await subAuthHeaders({"content-type":"application/json"}),
   body:JSON.stringify({method:"bkash",senderPhone,trxId,months,planType})
  });
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(data.error||"Payment verification failed");
  if($("sub-trx-id"))$("sub-trx-id").value="";
  if(data.subscription){
   applySubscriptionState(data.subscription,false);
  }
  if(!subscriptionState.locked)closeSubPayModal();
  showToast(data.message||t("subPaySuccess"),"success",5500);
  const dataGen=beginDataLoad(); loadUserData(dataGen); loadAllModules(dataGen);
  if($("page-cloud")?.classList.contains("active"))loadCloudStorage();
  if($("page-admin")?.classList.contains("active"))loadAdminPanel();
 }catch(err){
  if(errEl){errEl.hidden=false;errEl.textContent=err.message}
 }finally{
  if(btn)btn.disabled=false;
 }
});

function enhanceInlineFormFields(){
 document.querySelectorAll(".inline-form").forEach(form=>{
  [...form.children].forEach(child=>{
   if(child.tagName!=="LABEL"||child.querySelector("input,select,textarea"))return;
   const control=child.nextElementSibling;
   if(!control||!/^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName))return;
   const wrap=document.createElement("div");wrap.className="form-field";
   form.insertBefore(wrap,child);wrap.append(child,control);
   if(control.id&&!child.htmlFor)child.htmlFor=control.id;
  });
 });
}
enhanceInlineFormFields();
loadPublicSiteConfig();
showAppLoginNotice();
handleAppCodeReturn().catch(()=>{});
initFirebaseSdk();

window.SeraJarvisBridge={
 t,
 getLanguage:()=>language,
 setLanguage:lang=>{
  if(!["bn","en"].includes(lang))return;
  language=lang;
  localStorage.setItem("sera-language",language);
  applyLanguage();
 },
 getBusinessName:()=>$("business-name")?.value?.trim()||"",
 getUser:()=>currentUser,
 isVoiceEnabled:()=>jarvisVoiceEnabled,
 setVoiceEnabled:on=>{
  jarvisVoiceEnabled=Boolean(on);
  try{localStorage.setItem("sera-jarvis-voice",jarvisVoiceEnabled?"1":"0")}catch{}
  syncJarvisVoiceBtnUi();
  if(jarvisVoiceEnabled)window.SeraJarvisHud?.primeSpeech?.();
  else{window.SeraJarvisHud?.stopSpeaking?.();window.speechSynthesis?.cancel()}
 },
 getAuthHeaders:headers=>subAuthHeaders(headers),
 isSearchEnabled:()=>jarvisSearchEnabled,
 toggleSearch:()=>{
  $("jarvis-search-toggle")?.click();
  return jarvisSearchEnabled;
 },
 getHistory:()=>jarvisHistory,
 clearHistory:()=>{
  jarvisHistory=[];
  window.SeraJarvisHud?.stopSpeaking?.();
  window.speechSynthesis?.cancel();
  renderJarvisMessages();
 },
 isSending:()=>jarvisSending,
 sendMessage:(text,opts)=>sendJarvisMessage(text,opts),
 getLiveMetrics:()=>{
  const totalSales=salesData.reduce((sum,s)=>sum+(+s.sellPrice||0),0);
  const totalDue=getDueLedgerTotalOutstanding();
  const bAcct=currentUser?calculateWalletAccounting("bkash",buildMergedWalletTransactions("bkash")):{currentBalance:0};
  const nAcct=currentUser?calculateWalletAccounting("nagad",buildMergedWalletTransactions("nagad")):{currentBalance:0};
  return [
   {label:t("jarvisLiveProducts"),value:String(productsData.length)},
   {label:t("jarvisLiveSales"),value:"৳"+totalSales},
   {label:t("jarvisLiveDue"),value:"৳"+totalDue},
   {label:t("jarvisLiveBkash"),value:"৳"+bAcct.currentBalance},
   {label:t("jarvisLiveNagad"),value:"৳"+nAcct.currentBalance}
  ];
 },
 formatReplyDom:formatJarvisReplyDom,
 appendActionResultsBox,
 getAttachment:()=>jarvisAttachment,
 setAttachment:att=>{
  jarvisAttachment=att||null;
  if(!att&&$("jarvis-file-input"))$("jarvis-file-input").value="";
  updateJarvisAttachmentChip();
 },
 triggerAttach:()=>$("jarvis-file-input")?.click(),
 triggerLogout:()=>{
  window.SeraJarvisHud?.stopVision?.(true);
  logoutBtn?.click();
 },
 showStage:showJarvisStage,
 closeAllPopups:()=>executeSingleWorkspaceAction({name:"closeActivePopups",args:{includeHud:false}})
};
if(typeof window.SeraJarvisHud?.init==="function"){
 window.SeraJarvisHud.init(window.SeraJarvisBridge);
}else{
 window.dispatchEvent(new CustomEvent("sera-jarvis-bridge-ready",{detail:window.SeraJarvisBridge}));
}

window.SeraPaymentHost={
 getAuthHeaders:extra=>subAuthHeaders(extra),
 getAdminHeaders:async(extra={})=>{
  const h=await subAuthHeaders({"x-requested-with":"fetch",...extra});
  if(adminSessionToken)h["x-admin-token"]=adminSessionToken;
  return h;
 },
 getUser:()=>currentUser,
 getLanguage:()=>language,
 t,
 showToast,
 getSubscriptionState:()=>subscriptionState,
 applySubscriptionState:(sub,lock)=>applySubscriptionState(sub,lock),
 refreshSubscriptionStatus:()=>loadSubscriptionStatus(),
 openAuthModal:tab=>openAuthModal(tab),
 openSubPayModal:lock=>openSubPayModal(lock),
 closeSubPayModal:()=>closeSubPayModal(),
 getBusinessName:()=>$("business-name")?.value?.trim()||"সেরা বিজনেস হাব",
 getSelectedSubMethod:()=>selectedSubMethod,
 setSelectedSubMethod:m=>selectSubMethod(m)
};
if(typeof window.SeraPaymentGateway?.init==="function"){
 window.SeraPaymentGateway.init(window.SeraPaymentHost);
}else{
 window.dispatchEvent(new CustomEvent("sera-payment-host-ready",{detail:window.SeraPaymentHost}));
}

scheduleIdleFeatureScripts();

/* =========================================================
   DASHBOARD ANALYTICS, LIVE CLOCK, CTRL+K SEARCH & BENTO WIDGETS
   ========================================================= */

function updateHeroClock(){
 const clockEl=$("hero-live-clock"),dateEl=$("business-date"),connEl=$("hero-connection-status"),sideOnline=$("sidebar-online-label");
 const now=new Date();
 if(clockEl){
  clockEl.textContent=new Intl.DateTimeFormat(language==="en"?"en-US":"bn-BD",{
   hour:"numeric",minute:"2-digit",second:"2-digit",hour12:true,timeZone:"Asia/Dhaka"
  }).format(now);
 }
 if(dateEl){
  dateEl.textContent=new Intl.DateTimeFormat(language==="en"?"en-GB":"bn-BD",{
   weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"Asia/Dhaka"
  }).format(now);
 }
 const isOnline=navigator.onLine!==false;
 if(connEl){
  connEl.classList.toggle("is-offline",!isOnline);
  const txt=connEl.querySelector("span:last-child");
  if(txt)txt.textContent=isOnline?t("onlineStatus"):t("offlineStatus");
 }
 if(sideOnline)sideOnline.textContent=isOnline?t("onlineStatus"):t("offlineStatus");
}

function buildSparkPath(values,width=84,height=36,pad=4){
 const pts=Array.isArray(values)&&values.length?values:[0,0,0,0,0,0];
 const min=Math.min(...pts),max=Math.max(...pts);
 const span=max-min||1;
 const step=pts.length>1?(width-pad*2)/(pts.length-1):0;
 const coords=pts.map((v,i)=>({
  x:pad+i*step,
  y:height-pad-((v-min)/span)*(height-pad*2)
 }));
 let d=`M${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)}`;
 for(let i=1;i<coords.length;i++){
  const prev=coords[i-1],cur=coords[i];
  const mx=((prev.x+cur.x)/2).toFixed(1);
  d+=` C${mx},${prev.y.toFixed(1)} ${mx},${cur.y.toFixed(1)} ${cur.x.toFixed(1)},${cur.y.toFixed(1)}`;
 }
 const area=d+` L${coords[coords.length-1].x.toFixed(1)},${height} L${coords[0].x.toFixed(1)},${height} Z`;
 return{line:d,area};
}

function renderKpiSparkline(svgId,values,strokeColor,fillColor){
 const svg=$(svgId);
 if(!svg)return;
 const {line,area}=buildSparkPath(values);
 svg.innerHTML=`<path d="${area}" fill="${fillColor}"/><path d="${line}" fill="none" stroke="${strokeColor}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function aggregateSalesBuckets(range){
 const now=new Date();
 const todayStart=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
 const dayMs=86400000;
 let buckets=[];
 if(range==="7d"){
  const fmt=new Intl.DateTimeFormat(language==="en"?"en-US":"bn-BD",{weekday:"short"});
  for(let i=6;i>=0;i--){
   const start=todayStart-i*dayMs;
   buckets.push({label:fmt.format(new Date(start)),start,end:start+dayMs,sales:0,profit:0});
  }
 }else if(range==="30d"){
  for(let i=5;i>=0;i--){
   const start=todayStart-((i+1)*5-1)*dayMs;
   const end=todayStart-(i*5-1)*dayMs;
   const dt=new Date(end-dayMs);
   buckets.push({label:dt.getDate()+"/"+(dt.getMonth()+1),start,end,sales:0,profit:0});
  }
 }else if(range==="90d"){
  for(let i=5;i>=0;i--){
   const start=todayStart-((i+1)*15-1)*dayMs;
   const end=todayStart-(i*15-1)*dayMs;
   const dt=new Date(end-dayMs);
   buckets.push({label:new Intl.DateTimeFormat(language==="en"?"en-US":"bn-BD",{month:"short",day:"numeric"}).format(dt),start,end,sales:0,profit:0});
  }
 }else{
  const fmt=new Intl.DateTimeFormat(language==="en"?"en-US":"bn-BD",{month:"short"});
  for(let i=11;i>=0;i--){
   const mStart=new Date(now.getFullYear(),now.getMonth()-i,1);
   const mEnd=new Date(now.getFullYear(),now.getMonth()-i+1,1);
   buckets.push({label:fmt.format(mStart),start:mStart.getTime(),end:mEnd.getTime(),sales:0,profit:0});
  }
 }
 (salesData||[]).forEach(s=>{
  const ts=Date.parse(s.date||s.createdAt||0);
  if(!Number.isFinite(ts))return;
  const b=buckets.find(x=>ts>=x.start&&ts<x.end);
  if(b){b.sales+=+s.sellPrice||0;b.profit+=+s.profit||0;}
 });
 [...(moduleData.computerServices||[]),...(moduleData.printOrders||[])].forEach(item=>{
  const ts=Date.parse(item.createdAt||0);
  if(!Number.isFinite(ts))return;
  const b=buckets.find(x=>ts>=x.start&&ts<x.end);
  const amt=+item.price||0;
  if(b&&amt>0){b.sales+=amt;b.profit+=Math.round(amt*0.35);}
 });
 return buckets;
}

function renderSalesOverviewChart(){
 const svg=$("sales-overview-svg"),tip=$("dash-chart-tooltip");
 if(!svg)return;
 const buckets=aggregateSalesBuckets(dashChartRange);
 const W=640,H=220,padL=48,padR=22,padT=20,padB=34;
 const plotW=W-padL-padR,plotH=H-padT-padB;
 const rawMax=Math.max(1,...buckets.map(b=>Math.max(b.sales,b.profit)));
 const stepVal=Math.pow(10,Math.floor(Math.log10(rawMax)));
 const niceMax=Math.ceil(rawMax/stepVal)*stepVal;
 const yPos=v=>padT+plotH-(Math.max(0,v)/niceMax)*plotH;
 const xPos=i=>padL+(buckets.length>1?(i/(buckets.length-1))*plotW:plotW/2);

 const smoothCurve=(pts)=>{
  if(!pts.length)return"";
  let d=`M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for(let i=1;i<pts.length;i++){
   const p0=pts[i-1],p1=pts[i];
   const cx1=(p0.x+(p1.x-p0.x)*0.45).toFixed(1),cx2=(p0.x+(p1.x-p0.x)*0.55).toFixed(1);
   d+=` C${cx1},${p0.y.toFixed(1)} ${cx2},${p1.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
  }
  return d;
 };

 const sPts=buckets.map((b,i)=>({x:xPos(i),y:yPos(b.sales),b}));
 const pPts=buckets.map((b,i)=>({x:xPos(i),y:yPos(b.profit),b}));
 const sLine=smoothCurve(sPts),pLine=smoothCurve(pPts);
 const baseLineY=padT+plotH;
 const sArea=`${sLine} L${sPts[sPts.length-1].x.toFixed(1)},${baseLineY} L${sPts[0].x.toFixed(1)},${baseLineY} Z`;
 const pArea=`${pLine} L${pPts[pPts.length-1].x.toFixed(1)},${baseLineY} L${pPts[0].x.toFixed(1)},${baseLineY} Z`;

 const gridLines=[0,0.33,0.66,1].map(frac=>{
  const y=(padT+plotH*(1-frac)).toFixed(1);
  const val=Math.round(niceMax*frac);
  const lbl=val>=1000?`${Math.round(val/100)/10}k`:String(val);
  return`<line x1="${padL}" y1="${y}" x2="${W-padR}" y2="${y}" class="chart-grid-line"/><text x="${padL-8}" y="${Number(y)+4}" class="chart-axis-text" text-anchor="end">${lbl}</text>`;
 }).join("");

 const xLabels=buckets.map((b,i)=>`<text x="${xPos(i).toFixed(1)}" y="${H-10}" class="chart-axis-text" text-anchor="middle">${escapeHtml(b.label)}</text>`).join("");
 const dots=buckets.map((b,i)=>`
  <g class="chart-node" data-idx="${i}">
   <circle cx="${sPts[i].x.toFixed(1)}" cy="${sPts[i].y.toFixed(1)}" r="4.5" class="chart-dot-sales"/>
   <circle cx="${pPts[i].x.toFixed(1)}" cy="${pPts[i].y.toFixed(1)}" r="4.5" class="chart-dot-profit"/>
   <rect x="${(sPts[i].x-24).toFixed(1)}" y="${padT}" width="48" height="${plotH}" fill="transparent" class="chart-hit"/>
  </g>`).join("");

 svg.innerHTML=`<defs>
  <linearGradient id="dashSalesFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#2563eb" stop-opacity="0.26"/><stop offset="100%" stop-color="#2563eb" stop-opacity="0.02"/></linearGradient>
  <linearGradient id="dashProfitFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#16a34a" stop-opacity="0.22"/><stop offset="100%" stop-color="#16a34a" stop-opacity="0.02"/></linearGradient>
 </defs>
 ${gridLines}
 ${dashChartRange==="1y"?buckets.map((b,i)=>{
   const slot=plotW/Math.max(buckets.length,1),bw=Math.max(5,Math.min(16,slot*0.28));
   const cx=xPos(i);
   return `<rect class="chart-bar chart-bar-sales" x="${(cx-bw-1).toFixed(1)}" y="${yPos(b.sales).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0,baseLineY-yPos(b.sales)).toFixed(1)}" rx="2"/><rect class="chart-bar chart-bar-profit" x="${(cx+1).toFixed(1)}" y="${yPos(b.profit).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0,baseLineY-yPos(b.profit)).toFixed(1)}" rx="2"/>`;
 }).join(""):""}
 <path d="${sArea}" fill="url(#dashSalesFill)"/>
 <path d="${pArea}" fill="url(#dashProfitFill)"/>
 <path d="${sLine}" fill="none" stroke="#1d4ed8" stroke-width="2.8" stroke-linecap="round"/>
 <path d="${pLine}" fill="none" stroke="#16a34a" stroke-width="2.6" stroke-linecap="round"/>
 ${xLabels}
 ${dots}`;

 if(tip)tip.hidden=true;
 svg.querySelectorAll(".chart-node").forEach(node=>{
  const showNodeTip=()=>{
   const idx=Number(node.dataset.idx||0);
   const b=buckets[idx];
   if(!b||!tip)return;
   tip.innerHTML=`<strong>${escapeHtml(b.label)} · ৳${Math.round(b.sales)}</strong><span>${escapeHtml(t("chartLegendProfit"))}: ৳${Math.round(b.profit)}</span>`;
   const pct=buckets.length>1?(idx/(buckets.length-1))*100:50;
   tip.style.left=`clamp(68px, ${pct.toFixed(1)}%, calc(100% - 68px))`;
   tip.hidden=false;
  };
  node.addEventListener("mouseenter",showNodeTip);
  node.addEventListener("click",showNodeTip);
 });
}

function renderDashboardInsights(){
 const list=Array.isArray(productsData)?productsData:[];
 const totalCount=list.length;
 let okCount=0,lowCount=0,outCount=0;
 list.forEach(p=>{
  const st=+p.stock||0;
  if(st<=0)outCount++;
  else if(st<=5)lowCount++;
  else okCount++;
 });
 const healthyPct=totalCount?Math.round((okCount/totalCount)*100):0;

 if($("dash-total-products-val"))$("dash-total-products-val").textContent=language==="en"?`${totalCount}`:`${totalCount} টি`;
 if($("dash-products-delta")){
  const totalUnits=list.reduce((s,p)=>s+(+p.stock||0),0);
  $("dash-products-delta").textContent=language==="en"?`${totalUnits} units in stock`:`মোট স্টক: ${totalUnits} টি`;
 }
 if($("inv-donut-pct"))$("inv-donut-pct").textContent=`${healthyPct}%`;
 if($("inv-donut-total"))$("inv-donut-total").textContent=language==="en"?`${totalCount}`:`${totalCount} টি`;
 if($("inv-count-ok"))$("inv-count-ok").textContent=String(okCount);
 if($("inv-count-low"))$("inv-count-low").textContent=String(lowCount);
 if($("inv-count-out"))$("inv-count-out").textContent=String(outCount);
 if($("dash-inv-foot-text"))$("dash-inv-foot-text").textContent=t("invFootSummary").replace("{ok}",String(okCount)).replace("{low}",String(lowCount));

 const ring=$("inv-donut-ring");
 if(ring){
  const C=276.46;
  ring.setAttribute("stroke-dashoffset",(C*(1-healthyPct/100)).toFixed(2));
 }

 const buckets7=aggregateSalesBuckets("7d");
 renderKpiSparkline("spark-sales",buckets7.map(b=>b.sales),"#2563eb","rgba(37,99,235,0.16)");
 renderKpiSparkline("spark-profit",buckets7.map(b=>b.profit),"#16a34a","rgba(22,163,74,0.16)");
 const dueSeries=(moduleData.due||[]).slice(-6).map(d=>+d.amount||0);
 renderKpiSparkline("spark-due",dueSeries.length>=2?dueSeries:[0,0],"#7c3aed","rgba(124,58,237,0.15)");
 const prodSeries=list.slice(-6).map(p=>+p.stock||0);
 renderKpiSparkline("spark-products",prodSeries.length>=2?prodSeries:[0,0],"#ea580c","rgba(234,88,12,0.15)");

 renderSalesOverviewChart();

 const txBox=$("dash-recent-tx-list");
 if(txBox){
  if(!currentUser){
   txBox.innerHTML=`<p class="dash-tx-empty">${escapeHtml(t("loginToView"))}</p>`;
  }else{
   const feed=[];
   (salesData||[]).forEach(s=>{
    feed.push({
     title:`${t("txSalePrefix")} · ${s.productName||"Product"}`,
     ts:Date.parse(s.date||s.createdAt||0)||0,
     amount:+s.sellPrice||0,
     dir:"in"
    });
   });
   (moduleData.bkash||[]).forEach(x=>{
    const out=["cash-in","send-money","bill-pay"].includes(String(x.type||"").toLowerCase());
    feed.push({title:`bKash · ${x.name||x.phone||walletTypeLabel(x.type)}`,ts:Date.parse(x.createdAt||0)||0,amount:+x.amount||0,dir:out?"out":"in"});
   });
   (moduleData.nagad||[]).forEach(x=>{
    const out=["cash-in","send-money","bill-pay"].includes(String(x.type||"").toLowerCase());
    feed.push({title:`Nagad · ${x.name||x.phone||walletTypeLabel(x.type)}`,ts:Date.parse(x.createdAt||0)||0,amount:+x.amount||0,dir:out?"out":"in"});
   });
   (moduleData.due||[]).forEach(x=>{
    const isPay=x.entryType==="payment"||(!x.entryType&&x.status==="paid");
    feed.push({
     title:`${isPay?t("dueEntryTypePayment"):t("txDuePrefix")} · ${x.name||x.phone||""}`,
     ts:Date.parse(x.paidAt||x.createdAt||0)||0,
     amount:+x.amount||0,
     dir:isPay?"in":"out"
    });
   });
   feed.sort((a,b)=>b.ts-a.ts);
   const top=feed.slice(0,3);
   if(!top.length){
    txBox.innerHTML=`<p class="dash-tx-empty">${escapeHtml(t("txEmptyRecent"))}</p>`;
   }else{
    txBox.innerHTML=top.map(item=>{
     const isIn=item.dir==="in";
     const timeStr=item.ts?new Intl.DateTimeFormat(language==="en"?"en-US":"bn-BD",{day:"numeric",month:"short",hour:"numeric",minute:"2-digit"}).format(new Date(item.ts)):"-";
     return`<div class="dash-tx-row">
      <span class="dash-tx-arrow ${isIn?"is-in":"is-out"}"><i class="fa-solid ${isIn?"fa-arrow-up":"fa-arrow-down"}"></i></span>
      <div class="dash-tx-meta"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(timeStr)}</span></div>
      <strong class="dash-tx-amt ${isIn?"is-in":"is-out"}">${isIn?"+":"-"}৳${Math.round(item.amount)}</strong>
     </div>`;
    }).join("");
   }
  }
 }

 const secSummary=$("dash-security-summary");
 if(secSummary){
  const mfaOn=Boolean(currentUser&&(currentUser.mfaEnabled||accountMfaEnabled));
  secSummary.textContent=mfaOn?t("secActiveMfaHint"):t("secCardSubtitle");
 }
}

document.querySelectorAll("#dash-chart-range-tabs .dash-range-btn").forEach(btn=>{
 btn.addEventListener("click",()=>{
  dashChartRange=btn.dataset.range||"7d";
  document.querySelectorAll("#dash-chart-range-tabs .dash-range-btn").forEach(b=>b.classList.toggle("active",b===btn));
  renderSalesOverviewChart();
 });
});

$("dash-cloud-btn")?.addEventListener("click",()=>{
 if(isPageAllowedInShop("cloud",currentShopType||"studio"))showPage("cloud");
 else showPage("bkash");
});
$("dash-report-btn")?.addEventListener("click",()=>downloadPdfBtn?.click());
$("dash-quick-all-btn")?.addEventListener("click",()=>showPage("products"));
$("dash-inv-view-btn")?.addEventListener("click",()=>showPage("products"));
$("dash-tx-view-btn")?.addEventListener("click",()=>showPage("bkash"));
$("dash-security-btn")?.addEventListener("click",()=>{
 showPage("settings");
 setTimeout(()=>$("settings-security-section")?.scrollIntoView({behavior:"smooth",block:"start"}),120);
});
$("sidebar-plan-card")?.addEventListener("click",()=>openSubPayModal(false));

document.addEventListener("keydown",e=>{
 if((e.ctrlKey||e.metaKey)&&String(e.key||"").toLowerCase()==="k"){
  const tag=(document.activeElement?.tagName||"").toLowerCase();
  if(tag==="textarea")return;
  e.preventDefault();
  if($("page-dashboard")&&!$("page-dashboard").classList.contains("active"))showPage("dashboard");
  $("search-input")?.focus();
  $("search-input")?.select();
 }
});
window.addEventListener("online",updateHeroClock);
window.addEventListener("offline",updateHeroClock);
updateHeroClock();
setInterval(updateHeroClock,1000);
renderDashboardInsights();

function aggregateAdminChartBuckets(range,data){
 const now=new Date();
 const todayStart=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
 const dayMs=86400000;
 const locale=language==="en"?"en-US":"bn-BD";
 const buckets=[];
 if(range==="7d"){
  const fmt=new Intl.DateTimeFormat(locale,{weekday:"short"});
  for(let i=6;i>=0;i--){
   const start=todayStart-i*dayMs;
   buckets.push({label:fmt.format(new Date(start)),start,end:start+dayMs,income:0,expense:0});
  }
 }else if(range==="30d"){
  for(let i=5;i>=0;i--){
   const start=todayStart-((i+1)*5-1)*dayMs;
   const end=todayStart-(i*5-1)*dayMs;
   const dt=new Date(end-dayMs);
   buckets.push({label:`${dt.getDate()}/${dt.getMonth()+1}`,start,end,income:0,expense:0});
  }
 }else if(range==="90d"){
  const fmt=new Intl.DateTimeFormat(locale,{month:"short",day:"numeric"});
  for(let i=5;i>=0;i--){
   const start=todayStart-((i+1)*15-1)*dayMs;
   const end=todayStart-(i*15-1)*dayMs;
   buckets.push({label:fmt.format(new Date(end-dayMs)),start,end,income:0,expense:0});
  }
 }else{
  const fmt=new Intl.DateTimeFormat(locale,{month:"short"});
  for(let i=5;i>=0;i--){
   const mStart=new Date(now.getFullYear(),now.getMonth()-i,1);
   const mEnd=new Date(now.getFullYear(),now.getMonth()-i+1,1);
   buckets.push({label:fmt.format(mStart),start:mStart.getTime(),end:mEnd.getTime(),income:0,expense:0});
  }
 }
 const findBucket=ts=>Number.isFinite(ts)?buckets.find(x=>ts>=x.start&&ts<x.end):null;
 (salesData||[]).forEach(s=>{
  const ts=Date.parse(s.date||s.createdAt||0);
  const b=findBucket(ts);
  if(b){
   const sp=+s.sellPrice||0,pr=+s.profit||0;
   b.income+=sp;
   b.expense+=Math.max(0,sp-pr);
  }
 });
 [...(moduleData.computerServices||[]),...(moduleData.printOrders||[]),...(moduleData.school||[])].forEach(item=>{
  const ts=Date.parse(item.createdAt||0);
  const b=findBucket(ts);
  const amt=+item.price||+item.fee||0;
  if(b&&amt>0)b.income+=amt;
 });
 const subPayments=Array.isArray(data?.subscriptions?.payments)?data.subscriptions.payments:[];
 subPayments.forEach(p=>{
  if(p.status==="revoked")return;
  const ts=Number(p.createdAt)||Date.parse(p.createdAt||0);
  const b=findBucket(ts);
  if(b)b.income+=+p.amount||0;
 });
 (moduleData.due||[]).forEach(d=>{
  if(d.status==="paid")return;
  const ts=Date.parse(d.createdAt||0);
  const b=findBucket(ts);
  if(b)b.expense+=+d.amount||0;
 });
 return buckets;
}

function renderAdminIncomeChart(data){
 const svg=$("ad-income-svg");
 if(!svg)return;
 const buckets=aggregateAdminChartBuckets(adChartRange,data);
 const W=640,H=215,padL=44,padR=20,padT=18,padB=32;
 const plotW=W-padL-padR,plotH=H-padT-padB;
 const dataMax=Math.max(0,...buckets.map(b=>Math.max(b.income,b.expense)));
 if(dataMax<=0){
  svg.innerHTML=`<text x="${(W/2).toFixed(1)}" y="${(H/2).toFixed(1)}" class="ad-chart-axis" text-anchor="middle" style="font-size:14px">${language==="en"?"No transaction data yet":"কোনো লেনদেনের তথ্য নেই"}</text>`;
  return;
 }
 const stepVal=Math.pow(10,Math.floor(Math.log10(dataMax)));
 const niceMax=Math.ceil((dataMax*1.12)/stepVal)*stepVal;
 const yPos=v=>padT+plotH-(Math.max(0,v)/niceMax)*plotH;
 const xPos=i=>padL+(buckets.length>1?(i/(buckets.length-1))*plotW:plotW/2);
 const smoothCurve=pts=>{
  if(!pts.length)return"";
  let d=`M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for(let i=1;i<pts.length;i++){
   const p0=pts[i-1],p1=pts[i];
   const cx1=(p0.x+(p1.x-p0.x)*0.45).toFixed(1),cx2=(p0.x+(p1.x-p0.x)*0.55).toFixed(1);
   d+=` C${cx1},${p0.y.toFixed(1)} ${cx2},${p1.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
  }
  return d;
 };
 const inPts=buckets.map((b,i)=>({x:xPos(i),y:yPos(b.income)}));
 const outPts=buckets.map((b,i)=>({x:xPos(i),y:yPos(b.expense)}));
 const inLine=smoothCurve(inPts),outLine=smoothCurve(outPts);
 const baseLineY=padT+plotH;
 const inArea=`${inLine} L${inPts[inPts.length-1].x.toFixed(1)},${baseLineY} L${inPts[0].x.toFixed(1)},${baseLineY} Z`;
 const outArea=`${outLine} L${outPts[outPts.length-1].x.toFixed(1)},${baseLineY} L${outPts[0].x.toFixed(1)},${baseLineY} Z`;
 const gridLines=[0,0.2,0.4,0.6,0.8,1].map(frac=>{
  const y=(padT+plotH*(1-frac)).toFixed(1);
  const val=Math.round(niceMax*frac);
  const lbl=val>=1000?`${Math.round(val/100)/10}k`:String(val);
  return`<line x1="${padL}" y1="${y}" x2="${W-padR}" y2="${y}" class="ad-chart-grid"/><text x="${padL-8}" y="${Number(y)+4}" class="ad-chart-axis" text-anchor="end">${lbl}</text>`;
 }).join("");
 const xLabels=buckets.map((b,i)=>`<text x="${xPos(i).toFixed(1)}" y="${H-8}" class="ad-chart-axis" text-anchor="middle">${escapeHtml(b.label)}</text>`).join("");
 const dots=buckets.map((b,i)=>`
  <g>
   <circle cx="${inPts[i].x.toFixed(1)}" cy="${inPts[i].y.toFixed(1)}" r="4.5" fill="#38bdf8" stroke="#0b1f52" stroke-width="2" filter="url(#adGlow)"/>
   <circle cx="${outPts[i].x.toFixed(1)}" cy="${outPts[i].y.toFixed(1)}" r="4.5" fill="#4ade80" stroke="#052e16" stroke-width="2" filter="url(#adGlow)"/>
  </g>`).join("");
 svg.innerHTML=`<defs>
  <linearGradient id="adInFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0ea5e9" stop-opacity="0.32"/><stop offset="100%" stop-color="#0ea5e9" stop-opacity="0.02"/></linearGradient>
  <linearGradient id="adOutFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#22c55e" stop-opacity="0.24"/><stop offset="100%" stop-color="#22c55e" stop-opacity="0.01"/></linearGradient>
  <filter id="adGlow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.5" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
 </defs>
 ${gridLines}
 <path d="${inArea}" fill="url(#adInFill)"/>
 <path d="${outArea}" fill="url(#adOutFill)"/>
 <path d="${inLine}" fill="none" stroke="#38bdf8" stroke-width="2.8" stroke-linecap="round" filter="url(#adGlow)"/>
 <path d="${outLine}" fill="none" stroke="#4ade80" stroke-width="2.6" stroke-linecap="round" filter="url(#adGlow)"/>
 ${xLabels}
 ${dots}`;
}

function formatAdminShortTime(ts){
 if(!ts)return"-";
 const dt=new Date(Number(ts)||Date.parse(ts));
 if(Number.isNaN(dt.getTime()))return"-";
 const now=new Date();
 const todayStart=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
 const dayMs=86400000;
 const tStr=dt.toLocaleTimeString(language==="en"?"en-US":"en-US",{hour:"2-digit",minute:"2-digit"});
 if(dt.getTime()>=todayStart)return language==="en"?`Today ${tStr}`:`আজ ${tStr}`;
 if(dt.getTime()>=todayStart-dayMs)return language==="en"?"Yesterday":"গতকাল";
 return dt.toLocaleDateString("en-US",{day:"2-digit",month:"short"});
}

function renderAdminCosmicDashboard(data){
 const d=data||adminOverviewCache||{};
 const c=d.cloud||{},sub=d.subscriptions||{},sys=d.system||{};
 const adDateEl=$("ad-today-date");
 if(adDateEl){
  adDateEl.textContent=new Intl.DateTimeFormat(language==="en"?"en-US":"bn-BD",{
   weekday:"long",day:"2-digit",month:"long",year:"numeric",timeZone:"Asia/Dhaka"
  }).format(new Date());
 }

 document.querySelectorAll("#ad-chart-range-tabs .ad-range-btn").forEach(btn=>{
  const r=btn.dataset.range||"7d";
  const labels={
   bn:{"7d":"7 দিন","30d":"30 দিন","90d":"90 দিন","1y":"1 বছর"},
   en:{"7d":"7 Days","30d":"30 Days","90d":"90 Days","1y":"1 Year"}
  };
  btn.textContent=(labels[language]||labels.bn)[r]||btn.textContent;
  btn.classList.toggle("active",r===adChartRange);
 });

 const userMap=new Map();
 const addUser=(uid,name,email,ts)=>{
  const key=String(uid||email||"").trim();
  if(!key)return;
  const prev=userMap.get(key)||{uid:key,name:"",email:"",ts:0};
  const nextTs=Number(ts)||Date.parse(ts||0)||0;
  userMap.set(key,{
   uid:key,
   name:name||prev.name||String(email||key).split("@")[0],
   email:email||prev.email||key,
   ts:Math.max(prev.ts,nextTs)
  });
 };
 (lastAdminAliasReport?.aliases||[]).forEach(a=>addUser(a.primaryUserId,a.displayEmail?.split("@")[0],a.displayEmail||a.canonicalEmail,a.updatedAt||a.createdAt));
 (sub.accounts||[]).forEach(a=>addUser(a.uid,a.name,a.email,Math.max(Number(a.paidUntil)||0,Number(a.trialEndsAt)||0,Number(a.updatedAt)||0)));
 (c.users||[]).forEach(u=>addUser(u.owner_uid,u.owner_uid,u.owner_uid,u.last_upload));
 if(currentUser)addUser(currentUser.uid,currentUser.displayName,currentUser.email,Date.now());
 const allUsers=[...userMap.values()].sort((a,b)=>b.ts-a.ts);

 const subPayments=Array.isArray(sub.payments)?sub.payments:[];
 const txList=[];
 subPayments.forEach(p=>{
  txList.push({
   method:String(p.method||"bkash").toLowerCase(),
   label:String(p.method||"").toLowerCase()==="nagad"?"Nagad":String(p.method||"").toLowerCase()==="rocket"?"Rocket":"bKash",
   amount:+p.amount||0,
   ts:Number(p.createdAt)||Date.parse(p.createdAt||0)||0,
   status:p.status==="revoked"?t("subBadgeRevoked"):t("adminStatusSuccess"),
   search:`${p.name||""} ${p.email||""} ${p.senderPhone||""} ${p.trxId||""} ${p.method||""}`.toLowerCase()
  });
 });
 (moduleData.bkash||[]).forEach(x=>txList.push({
  method:"bkash",label:"bKash",amount:+x.amount||0,ts:Date.parse(x.createdAt||0)||0,
  status:t("adminStatusSuccess"),search:`bkash ${x.name||""} ${x.phone||""}`.toLowerCase()
 }));
 (moduleData.nagad||[]).forEach(x=>txList.push({
  method:"nagad",label:"Nagad",amount:+x.amount||0,ts:Date.parse(x.createdAt||0)||0,
  status:t("adminStatusSuccess"),search:`nagad ${x.name||""} ${x.phone||""}`.toLowerCase()
 }));
 (salesData||[]).forEach(s=>txList.push({
  method:"ssl",label:s.productName||t("txSalePrefix"),amount:+s.sellPrice||0,ts:Date.parse(s.date||s.createdAt||0)||0,
  status:t("adminStatusSuccess"),search:`sale ${s.productName||""}`.toLowerCase()
 }));
 txList.sort((a,b)=>b.ts-a.ts);

 const totalIncome=(salesData||[]).reduce((s,x)=>s+(+x.sellPrice||0),0)
  +(+sub.totalRevenue||0)
  +(moduleData.computerServices||[]).reduce((s,x)=>s+(+x.price||0),0)
  +(moduleData.printOrders||[]).reduce((s,x)=>s+(+x.price||0),0);
 const totalExpense=(salesData||[]).reduce((s,x)=>s+Math.max(0,(+x.sellPrice||0)-(+x.profit||0)),0)
  +getDueLedgerTotalOutstanding();

 if($("ad-kpi-users"))$("ad-kpi-users").textContent=allUsers.length.toLocaleString("en-US");
 if($("ad-kpi-txs"))$("ad-kpi-txs").textContent=txList.length.toLocaleString("en-US");
 if($("ad-kpi-income"))$("ad-kpi-income").textContent=`৳${Math.round(totalIncome).toLocaleString("en-US")}`;
 if($("ad-kpi-expense"))$("ad-kpi-expense").textContent=`৳${Math.round(totalExpense).toLocaleString("en-US")}`;

 const lowStockCount=(productsData||[]).filter(p=>(+p.stock||0)<=5).length;
 const flagCount=Number(lastAdminAliasReport?.summary?.flagCount||0);
 const secAlerts=Number(lastAdminSecurityOverview?.metrics?.failedAlerts24h||0);
 const bellTotal=lowStockCount+flagCount+secAlerts+(Number(sub.expiredCount)||0);
 if($("ad-bell-count"))$("ad-bell-count").textContent=String(bellTotal);

 const realMetrics=sys.metrics&&typeof sys.metrics==="object"?sys.metrics:null;
 const loadRow=$("ad-sys-load-row"),memRow=$("ad-sys-mem-row");
 if(realMetrics&&typeof realMetrics.cpuPct==="number"){
  const loadPct=Math.min(100,Math.max(0,Math.round(realMetrics.cpuPct)));
  if(loadRow)loadRow.hidden=false;
  if($("ad-sys-load-bar"))$("ad-sys-load-bar").style.width=`${loadPct}%`;
  if($("ad-sys-load-val"))$("ad-sys-load-val").textContent=`${loadPct}%`;
 }else{
  if(loadRow)loadRow.hidden=true;
 }
 if(realMetrics&&typeof realMetrics.memPct==="number"){
  const memPct=Math.min(100,Math.max(0,Math.round(realMetrics.memPct)));
  if(memRow)memRow.hidden=false;
  if($("ad-sys-mem-bar"))$("ad-sys-mem-bar").style.width=`${memPct}%`;
  if($("ad-sys-mem-val"))$("ad-sys-mem-val").textContent=`${memPct}%`;
 }else{
  if(memRow)memRow.hidden=true;
 }

 renderAdminIncomeChart(d);

 const q=String(adSearchQuery||"").trim().toLowerCase();
 const usersList=$("ad-recent-users-list");
 if(usersList){
  const filteredUsers=q?allUsers.filter(u=>`${u.name} ${u.email} ${u.uid}`.toLowerCase().includes(q)):allUsers;
  const topUsers=filteredUsers.slice(0,4);
  usersList.innerHTML=topUsers.length?topUsers.map((u,idx)=>{
   const initials=String(u.name||"U").trim().slice(0,2).toUpperCase();
   const avatarHtml=currentUser&&currentUser.photoURL&&u.email===currentUser.email
    ?`<img src="${escapeHtml(currentUser.photoURL)}" alt="">`
    :escapeHtml(initials);
   const timeTxt=u.ts?formatAdminShortTime(u.ts):"-";
   return`<div class="ad-user-row">
    <div class="ad-user-left">
     <span class="ad-user-avatar">${avatarHtml}</span>
     <div class="ad-user-meta"><strong>${escapeHtml(u.name)}</strong><span>${escapeHtml(u.email)}</span></div>
    </div>
    <span class="ad-time-pill ${idx>=3?"is-muted":""}">${escapeHtml(timeTxt)}</span>
   </div>`;
  }).join(""):`<p class="hint" style="margin:6px 0">${escapeHtml(t("adminNoUsers"))}</p>`;
 }

 const txBox=$("ad-recent-txs-list");
 if(txBox){
  const filteredTx=q?txList.filter(item=>item.search.includes(q)||item.label.toLowerCase().includes(q)||String(item.amount).includes(q)):txList;
  const topTx=filteredTx.slice(0,4);
  txBox.innerHTML=topTx.length?topTx.map(item=>{
   const icClass=item.method==="nagad"?"is-nagad":item.method==="rocket"?"is-rocket":item.method==="bkash"?"is-bkash":"is-ssl";
   const icShort=item.method==="nagad"?"Nag":item.method==="rocket"?"Rkt":item.method==="bkash"?"bK":"SSL";
   const dtStr=item.ts?new Date(item.ts).toLocaleString("en-US",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"}):"-";
   return`<div class="ad-tx-row">
    <div class="ad-tx-left">
     <span class="ad-gw-ic ${icClass}">${icShort}</span>
     <span class="ad-tx-name">${escapeHtml(item.label)}</span>
    </div>
    <strong class="ad-tx-amt">৳${Math.round(item.amount).toLocaleString("en-US")}</strong>
    <span class="ad-tx-badge">${escapeHtml(item.status)}</span>
    <span class="ad-tx-time">${escapeHtml(dtStr)}</span>
   </div>`;
  }).join(""):`<p class="hint" style="margin:6px 0">${escapeHtml(t("noTransactions"))}</p>`;
 }
}

document.querySelectorAll("#ad-chart-range-tabs .ad-range-btn").forEach(btn=>{
 btn.addEventListener("click",()=>{
  adChartRange=btn.dataset.range||"7d";
  document.querySelectorAll("#ad-chart-range-tabs .ad-range-btn").forEach(b=>b.classList.toggle("active",b===btn));
  renderAdminIncomeChart(adminOverviewCache||{});
 });
});
$("ad-search-input")?.addEventListener("input",e=>{
 adSearchQuery=e.target.value||"";
 renderAdminCosmicDashboard(adminOverviewCache);
});
$("ad-fullscreen-btn")?.addEventListener("click",async()=>{
 try{
  if(!document.fullscreenElement)await document.documentElement.requestFullscreen();
  else await document.exitFullscreen();
 }catch{}
});
$("ad-bell-btn")?.addEventListener("click",()=>{
 const count=$("ad-bell-count")?.textContent||"0";
 showToast(language==="en"?`Active system alerts: ${count}`:`সক্রিয় সিস্টেম অ্যালার্ট: ${count}`,"info",2600);
 $("admin-security-card")?.scrollIntoView({behavior:"smooth",block:"start"});
});
$("ad-q-users-btn")?.addEventListener("click",()=>$("admin-aliases-card")?.scrollIntoView({behavior:"smooth",block:"start"}));
$("ad-view-users-btn")?.addEventListener("click",()=>$("admin-aliases-card")?.scrollIntoView({behavior:"smooth",block:"start"}));
$("ad-q-sub-btn")?.addEventListener("click",()=>$("admin-subscriptions-card")?.scrollIntoView({behavior:"smooth",block:"start"}));
$("ad-view-txs-btn")?.addEventListener("click",()=>$("admin-subscriptions-card")?.scrollIntoView({behavior:"smooth",block:"start"}));
$("ad-q-verify-btn")?.addEventListener("click",()=>$("admin-gateway-payments-card")?.scrollIntoView({behavior:"smooth",block:"start"}));
$("ad-q-cloud-btn")?.addEventListener("click",()=>{
 if(isPageAllowedInShop("cloud",currentShopType||"studio"))showPage("cloud");
 else $("admin-cloud-files")?.scrollIntoView({behavior:"smooth",block:"start"});
});
renderAdminCosmicDashboard(adminOverviewCache);

// Help Center Module (#page-help) — HELP_GUIDE_CATALOG declared above applyLanguage() to avoid TDZ

function getHelpTicketsStorageKey(){
 return `sera-help-tickets-${currentUser?.uid||"guest"}`;
}
function loadHelpTickets(){
 try{
  const raw=localStorage.getItem(getHelpTicketsStorageKey());
  const parsed=raw?JSON.parse(raw):[];
  return Array.isArray(parsed)?parsed:[];
 }catch{return []}
}
function saveHelpTickets(list){
 try{localStorage.setItem(getHelpTicketsStorageKey(),JSON.stringify(list.slice(0,30)))}catch{}
}
function renderHelpCenter(){
 const emailEl=$("help-support-email-text");
 const emailVal=String(siteConfigState?.supportEmail||"").trim()||"mbaladin295@gmail.com";
 if(emailEl)emailEl.textContent=emailVal;

 const guidesGrid=$("help-guides-grid");
 if(guidesGrid){
  const q=String(helpSearchQuery||"").trim().toLowerCase();
  const visibleGuides=HELP_GUIDE_CATALOG.filter(item=>{
   const allowed=item.page==="subscription"?true:isPageAllowedInShop(item.page,currentShopType);
   if(!allowed)return false;
   if(!q)return true;
   return `${item.bnTitle} ${item.enTitle} ${item.bnDesc} ${item.enDesc} ${item.bnStep} ${item.enStep}`.toLowerCase().includes(q);
  });
  if(!visibleGuides.length){
   guidesGrid.innerHTML=`<p class="hint" style="grid-column:1/-1;margin:8px 0">${escapeHtml(t("helpNoMatch"))}</p>`;
  }else{
   guidesGrid.innerHTML=visibleGuides.map(item=>{
    const title=language==="en"?item.enTitle:item.bnTitle;
    const step=language==="en"?item.enStep:item.bnStep;
    const desc=language==="en"?item.enDesc:item.bnDesc;
    const btnHtml=item.page==="subscription"
     ?`<button type="button" class="small-btn stock-btn" data-open-plan="1">${escapeHtml(t("helpOpenPlanBtn"))}</button>`
     :`<button type="button" class="small-btn stock-btn" data-jump-page="${escapeHtml(item.page)}">${escapeHtml(t("helpOpenModuleBtn"))}</button>`;
    return `<article class="help-guide-card">
     <div>
      <div class="help-guide-top">
       <span class="help-guide-ic"><i class="fa-solid ${escapeHtml(item.icon)}"></i></span>
       <div>
        <strong>${escapeHtml(title)}</strong>
        <span class="help-guide-tag">${escapeHtml(step)}</span>
       </div>
      </div>
      <p class="help-guide-desc" style="margin-top:9px">${escapeHtml(desc)}</p>
     </div>
     <div class="help-guide-foot">
      <span class="help-guide-step">${escapeHtml(item.page==="subscription"?(language==="en"?"Plan & Billing":"বিলিং"):(language==="en"?"Direct Shortcut":"সরাসরি যান"))}</span>
      ${btnHtml}
     </div>
    </article>`;
   }).join("");
  }
 }

 const listEl=$("help-tickets-list");
 if(listEl){
  const tickets=loadHelpTickets();
  if(!tickets.length){
   listEl.innerHTML=`<p class="hint" style="margin:6px 0">${escapeHtml(t("helpNoTickets"))}</p>`;
  }else{
   const topicMap={
    general:t("helpTopicGeneral"),
    sales:t("helpTopicSales"),
    wallet:t("helpTopicWallet"),
    cloud:t("helpTopicCloud"),
    billing:t("helpTopicBilling"),
    technical:t("helpTopicTech")
   };
   listEl.innerHTML=tickets.map(item=>{
    const dt=new Date(item.createdAt||Date.now()).toLocaleString(language==="en"?"en-GB":"bn-BD",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"});
    return `<div class="help-ticket-item">
     <div class="help-ticket-head">
      <strong>${escapeHtml(item.subject||"")}</strong>
      <span class="help-ticket-badge">${escapeHtml(topicMap[item.topic]||item.topic||"")}</span>
     </div>
     <p class="help-ticket-msg">${escapeHtml(item.message||"")}</p>
     <div class="help-ticket-meta">
      <span>${escapeHtml(dt)}</span>
      <button type="button" class="small-btn danger" data-help-del-id="${escapeHtml(item.id)}"><i class="fa-solid fa-trash"></i></button>
     </div>
    </div>`;
   }).join("");
  }
 }
}

$("help-search-input")?.addEventListener("input",e=>{
 helpSearchQuery=e.target.value||"";
 renderHelpCenter();
});
$("help-guides-grid")?.addEventListener("click",e=>{
 const jumpBtn=e.target.closest("[data-jump-page]");
 if(jumpBtn){
  showPage(jumpBtn.dataset.jumpPage);
  return;
 }
 if(e.target.closest("[data-open-plan]")){
  openSubPayModal(false);
 }
});
$("help-copy-email-btn")?.addEventListener("click",async()=>{
 const email=($("help-support-email-text")?.textContent||"").trim();
 if(!email)return;
 try{await navigator.clipboard.writeText(email);}catch{}
 showToast(t("helpEmailCopied"),"success",2200);
});
$("help-security-jump-btn")?.addEventListener("click",()=>showPage("settings"));
function launchJarvisFromHelp(promptText){
 showPage("ai-agent");
 const clean=String(promptText||"").trim();
 if(!clean)return;
 setTimeout(()=>{
  if(typeof sendJarvisMessage==="function")sendJarvisMessage(clean);
 },120);
}
$("help-open-jarvis-btn")?.addEventListener("click",()=>launchJarvisFromHelp(""));
$("help-jarvis-card-btn")?.addEventListener("click",()=>launchJarvisFromHelp(language==="en"?"Explain all main features of Sera Business Hub clearly.":"সেরা বিজনেস হাবের সবগুলো অপশনের কাজ আমাকে সহজভাবে বুঝিয়ে দাও।"));
$("help-send-to-jarvis-btn")?.addEventListener("click",()=>{
 const subj=($("help-subject")?.value||"").trim();
 const msg=($("help-message")?.value||"").trim();
 const prompt=[subj,msg].filter(Boolean).join(" — ")||(language==="en"?"Help me use Sera Business Hub":"অ্যাপটি ব্যবহারে আমাকে সাহায্য করো");
 launchJarvisFromHelp(prompt);
});
$("help-ticket-form")?.addEventListener("submit",e=>{
 e.preventDefault();
 const topic=$("help-topic")?.value||"general";
 const subject=($("help-subject")?.value||"").trim();
 const message=($("help-message")?.value||"").trim();
 if(!subject||!message)return;
 const tickets=loadHelpTickets();
 tickets.unshift({id:"ht_"+Date.now(),topic,subject,message,createdAt:Date.now()});
 saveHelpTickets(tickets);
 e.target.reset();
 renderHelpCenter();
 showToast(t("helpTicketSaved"),"success",2500);
});
$("help-tickets-list")?.addEventListener("click",e=>{
 const delBtn=e.target.closest("[data-help-del-id]");
 if(!delBtn)return;
 const id=delBtn.dataset.helpDelId;
 const next=loadHelpTickets().filter(item=>item.id!==id);
 saveHelpTickets(next);
 renderHelpCenter();
});
renderHelpCenter();


