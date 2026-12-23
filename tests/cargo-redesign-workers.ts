// Cargo redesign (أنس 2026-12-23): admin vehicle settings add/remove,
// driver order offer accept/reject, loading workers from services section
// invited in the exact requested number, scheduled workers at T-60 while
// driver is offered immediately, movement gated on workers.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-cargo-redesign.db bun tests/cargo-redesign-workers.ts
import assert from 'node:assert';
import { db, initDatabase } from '../src/server/db.ts';
import { initHomeServicesTables } from '../src/server/homeServicesSystem.ts';
import {
  autoAssignCargoMove, dispatchCargoWorkers, estimateCargoMovePricing, getCargoSettings,
  initCargoMovingSchema, registerCargoMovingRoutes, respondCargoCaptainOffer,
  respondCargoWorker, saveCargoSettings, sweepPendingCargoMoves,
} from '../src/server/cargoMoving.ts';

initDatabase(); initHomeServicesTables(); initCargoMovingSchema();
const pushes:any[]=[]; const deps={enqueueSystemPushNotification:(p:any)=>pushes.push(p),broadcastToRooms:()=>{}};

// Workers job exists in services section and providers can choose it.
assert.ok(db.prepare("SELECT id FROM home_services_catalog WHERE id='hsvc_cargo_loading_unloading'").get());
function provider(id:string,name:string,lat:number){
  db.prepare(`INSERT INTO service_providers (id,full_name,display_name_ar,phone,password_hash,category_id,approval_status,is_available,lat,lng,rating_avg,rating_count)
    VALUES (?,?,?,?,?,'hsec_cargo_workers','approved',1,?,?,4.8,10)`).run(id,name,name,`010${id.slice(-8)}`,'x',lat,31.93);
  db.prepare(`INSERT INTO service_provider_services (id,provider_id,service_id) VALUES (?,?, 'hsvc_cargo_loading_unloading')`).run(`${id}|w`,id);
}
provider('worker_0001','عامل أول',31.151); provider('worker_0002','عامل تاني',31.152); provider('worker_0003','عامل تالت',31.153);

// Captains for offer flow.
function captain(id:string,name:string,lat:number){
  db.prepare(`INSERT INTO captains (id,user_id,full_name,phone,national_id,zone_name,vehicle_type,vehicle_model,plate_number,allowed_services_json,is_eligible_for_rides,verification_status,availability_status,lat,lng,location_updated_at)
   VALUES (?,?,?,?,?,'وسط المنزلة','tricycle','t',?,'["parcels","cargo"]',0,'approved','available',?,31.93,datetime('now'))`).run(id,id,name,`011${id.slice(-8)}`,`nid${id}`,`P${id}`,lat);
  db.prepare(`INSERT INTO wallets (id,user_id,owner_name,owner_type,available_balance) VALUES (?,?,?,'captain',100)`).run(`wal${id}`,id,name);
}
captain('driver_0001','سواق أول',31.151); captain('driver_0002','سواق تاني',31.16);

let seq=0;
function move(over:Record<string,unknown>={}):string{seq++;const id=`cmv_r${seq}`;
 const row:Record<string,unknown>={id,request_number:`MOV-R${seq}`,customer_id:'cust1',customer_name:'عميل',customer_phone:'0100',vehicle_choice:'tricycle',final_vehicle:'tricycle',pickup_address:'المنزلة',pickup_lat:31.15,pickup_lng:31.93,dropoff_address:'العزيزة',dropoff_lat:31.16,dropoff_lng:31.94,distance_km:3,items_description:'كنبة وثلاجة',needs_workers:1,workers_count:2,workers_service_id:'hsvc_cargo_loading_unloading',schedule_type:'immediate',status:'pending',delivery_otp:'1234',...over};
 const cols=Object.keys(row);db.prepare(`INSERT INTO cargo_move_requests (${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')})`).run(...cols.map(c=>row[c] as any));return id;}

// Settings: admin adds a vehicle, estimate uses it; removing/deactivating hides it.
const base=getCargoSettings();
saveCargoSettings({worker_service_id:'hsvc_cargo_loading_unloading',vehicles:[...base.vehicles,
 {id:'half_truck',name_ar:'نص نقل',subtitle_ar:'حمولة أكبر',capacity_ar:'حتى 3 طن',captain_vehicle_type:'quarter_truck',base_fare:200,per_km:20,min_fare:250,worker_fee:100,is_active:true,sort_order:3}]});
let est=estimateCargoMovePricing({vehicle_choice:'half_truck',needs_workers:true,workers_count:2});
assert.equal(est.selected?.name_ar,'نص نقل'); assert.equal(est.selected?.workers_fare,200);
saveCargoSettings({worker_service_id:'hsvc_cargo_loading_unloading',vehicles:base.vehicles});
est=estimateCargoMovePricing({vehicle_choice:'half_truck'});
assert.notEqual(est.vehicle_choice,'half_truck','removed vehicle no longer offered');

// Immediate: exactly 2 workers invited; one declines -> third invited.
const m1=move(); assert.equal(dispatchCargoWorkers(m1,deps),2);
let workers=JSON.parse((db.prepare('SELECT workers_json FROM cargo_move_requests WHERE id=?').get(m1) as any).workers_json);
assert.equal(workers.filter((w:any)=>w.status==='invited').length,2);
assert.equal(pushes.filter(p=>p.targetApp==='merchant'&&p.extraData?.cargo_move_id===m1).length,2,'exactly requested workers notified');
assert.ok(pushes.filter(p=>p.targetApp==='merchant'&&p.extraData?.cargo_move_id===m1).every(p=>p.urgentOrder===true&&p.extraData?.urgent_order==='1'),'worker invite is urgent: floating window reaches the worker');
assert.ok(pushes.filter(p=>p.targetApp==='merchant'&&p.extraData?.cargo_move_id===m1).every(p=>p.deepLink==='cargo_worker'),'worker push deepLink opens the task, not generic notifications');
assert.equal(respondCargoWorker(m1,'worker_0001','decline',deps).ok,true);
workers=JSON.parse((db.prepare('SELECT workers_json FROM cargo_move_requests WHERE id=?').get(m1) as any).workers_json);
assert.equal(workers.filter((w:any)=>w.status==='invited').length,2,'decline invites next worker');
assert.ok(workers.some((w:any)=>w.provider_id==='worker_0003'&&w.status==='invited'));

// Driver offer: first rejects -> offered to second, never back to first; second accepts.
const offer=autoAssignCargoMove(m1,deps); assert.equal(offer.offered,true); assert.equal(offer.captain_id,'driver_0001');
assert.ok(pushes.some(p=>p.targetApp==='captain'&&p.recipientId==='driver_0001'&&p.urgentOrder===true&&p.extraData?.urgent_order==='1'&&p.deepLink==='cargo_move'),'driver offer is urgent: floating window reaches the driver');
const rej=respondCargoCaptainOffer(m1,'driver_0001',false,deps); assert.equal(rej.ok,true);
assert.equal((rej as any).next_offer.captain_id,'driver_0002');
assert.equal(respondCargoCaptainOffer(m1,'driver_0002',true,deps).ok,true);
assert.ok(pushes.some(p=>p.targetApp==='captain'&&p.recipientId==='driver_0002'&&String(p.titleAr).includes('تعهدك')&&String(p.bodyAr).includes('تحافظ على أغراض العميل سليمة')),'pledge notice reaches the driver on accept');
assert.equal((db.prepare('SELECT status FROM cargo_move_requests WHERE id=?').get(m1) as any).status,'captain_assigned');

// Movement gate through the real status route.
const routes=new Map<string,Function>(); const app:any={};
for(const m of ['get','post','put','patch'])app[m]=(path:string,...h:Function[])=>routes.set(`${m.toUpperCase()} ${path}`,h[h.length-1]);
registerCargoMovingRoutes(app,deps);
async function status(next:string){const h=routes.get('PATCH /api/cargo-moves/:id/status')!;let code=200,payload:any;
 await h({params:{id:m1},body:{status:next},auth:{id:'driver_0002',actorType:'captain',role:'captain',fullName:'سواق تاني'}},{status(c:number){code=c;return this;},json(p:any){payload=p;return this;},setHeader(){}});
 return{code,payload};}
assert.equal((await status('driver_on_the_way')).code,400,'driver cannot move before workers accept');
respondCargoWorker(m1,'worker_0002','accept',deps); respondCargoWorker(m1,'worker_0003','accept',deps);
assert.equal((await status('driver_on_the_way')).code,200,'driver moves once workers are in');
assert.equal((await status('loading')).code,400,'loading waits for workers to arrive');
respondCargoWorker(m1,'worker_0002','arrived',deps); respondCargoWorker(m1,'worker_0003','arrived',deps);
assert.equal((await status('loading')).code,200);

// Scheduled: workers not invited before T-60; sweep invites at T-60.
db.prepare("UPDATE cargo_move_requests SET status='delivered' WHERE id=?").run(m1);
const when=new Date(Date.now()+3*3600*1000);
const m2=move({schedule_type:'scheduled',scheduled_at:when.toISOString(),workers_dispatch_at:new Date(when.getTime()-3600*1000).toISOString()});
assert.equal(dispatchCargoWorkers(m2,deps),0,'workers wait until one hour before');
db.prepare('UPDATE cargo_move_requests SET workers_dispatch_at=? WHERE id=?').run(new Date(Date.now()-1000).toISOString(),m2);
sweepPendingCargoMoves(deps);
workers=JSON.parse((db.prepare('SELECT workers_json FROM cargo_move_requests WHERE id=?').get(m2) as any).workers_json);
assert.equal(workers.filter((w:any)=>w.status==='invited').length,2,'sweep invites workers at T-60');

// Dashboard worker wage: one global control overrides per-vehicle fees.
saveCargoSettings({worker_service_id:'hsvc_cargo_loading_unloading',worker_fee:120,vehicles:base.vehicles});
est=estimateCargoMovePricing({vehicle_choice:'tricycle',needs_workers:true,workers_count:2});
assert.equal(est.worker_fee,120); assert.equal(est.selected?.worker_unit_fee,120);
assert.equal(est.selected?.workers_fare,240,'global worker wage drives the customer total');
saveCargoSettings({worker_service_id:'hsvc_cargo_loading_unloading',worker_fee:null,vehicles:base.vehicles});
est=estimateCargoMovePricing({vehicle_choice:'tricycle',needs_workers:true,workers_count:2});
assert.equal(est.selected?.worker_unit_fee,75,'clearing the global wage falls back to the vehicle fee');

console.log('cargo-redesign-workers: ALL PASS');
