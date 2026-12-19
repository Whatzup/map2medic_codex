// Called only by mysql-check.mjs against its guarded disposable database.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir,writeFile,rm,readFile} from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import bookingsRouter from '../server/routes/bookings.ts';
import workspaceRouter from '../server/routes/workspace.ts';
import {withConnection,executeStmt,queryOne} from '../server/db.ts';
import {UPLOADS_ROOT} from '../server/config.ts';
import {signUserToken} from '../server/utils/authHelpers.ts';
import {updateBookingItemStatus} from '../server/services/bookingService.ts';

export async function checkProviderVisits(){
 const run=(sql,args=[])=>withConnection(c=>executeStmt(c,sql,args));
 const read=(sql,args=[])=>withConnection(c=>queryOne(c,sql,args));
 await run("INSERT INTO users(uid,name,role) VALUES('visit-other','Unassigned fixture','provider')");
 await run("INSERT INTO providers(id,user_id,title,verification_status) VALUES('visit-other','visit-other','Fixture','approved')");
 await run("INSERT INTO bookings(id,patient_id,provider_id,scheduled_date,time_slot,status,start_service_otp,booking_items) VALUES('visit-workflow','pa','doc',CURRENT_DATE,'fixture','arrived','4827','[]'),('visit-empty','pa','doc',CURRENT_DATE,'fixture','in_progress','4837','[]')");
 const dir=path.join(UPLOADS_ROOT,'prescriptions');await mkdir(dir,{recursive:true});
 const file=path.join(dir,'visit-workflow.png'),pdf=path.join(dir,'visit-workflow.pdf');
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jC3cAAAAASUVORK5CYII=','base64');
 await writeFile(file,png,{flag:'wx'});await writeFile(pdf,Buffer.from('%PDF-1.4\nfixture content\n%%EOF'),{flag:'wx'});
 await run("INSERT INTO prescriptions(id,booking_id,patient_id,medication_name,dosage,frequency,file_url,file_name) VALUES('visit-rx','visit-workflow','pa','Uploaded fixture','','','/uploads/prescriptions/visit-workflow.png','patient.png'),('visit-rx-other','visit-workflow','pb','Wrong member','','','/uploads/prescriptions/visit-workflow.png','wrong.png'),('visit-rx-pdf','visit-workflow','pa','Legacy fixture','','',NULL,NULL)");
 await run("UPDATE prescriptions SET instructions='[File: https://legacy.example/uploads/prescriptions/visit-workflow.pdf|legacy.pdf]' WHERE id='visit-rx-pdf'");
 const app=express();app.use(express.json(),cookieParser(),bookingsRouter,workspaceRouter);
 const http=app.listen(0,'127.0.0.1');await once(http,'listening');
 const base='http://127.0.0.1:'+http.address().port;
 const tokens={assigned:signUserToken({uid:'doctor',role:'provider',providerId:'doc'}),other:signUserToken({uid:'visit-other',role:'provider',providerId:'visit-other'}),patient:signUserToken({uid:'ua',role:'patient'}),stranger:signUserToken({uid:'ub',role:'patient'}),admin:signUserToken({uid:'staff',role:'admin',adminRole:'super_admin'})};
 const request=(route,role='assigned',body,method=body?'POST':'GET',cookie=false)=>fetch(base+route,{method,headers:{...(role?cookie?{Cookie:'m2m_token='+tokens[role]}:{Authorization:'Bearer '+tokens[role]}:{}),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const rx='/api/bookings/visit-workflow/prescriptions';
 try{
  assert.equal((await request(rx,null)).status,401);
  await run("UPDATE bookings SET status='accepted',current_eta_minutes=27 WHERE id='visit-empty'");
  assert.equal((await request('/api/bookings/visit-empty/enroute','assigned',{})).status,200);
  assert.equal(Number((await read("SELECT current_eta_minutes FROM bookings WHERE id='visit-empty'")).current_eta_minutes),27);
  assert.equal((await request('/api/bookings/visit-empty/arrived','assigned',{})).status,200);
  await run("UPDATE bookings SET status='in_progress' WHERE id='visit-empty'");
  for(const role of ['assigned','patient','admin']){
   const response=await request(rx,role);assert.equal(response.status,200);
   const data=await response.json();assert.deepEqual(data.items.map(r=>r.id).sort(),['visit-rx','visit-rx-pdf']);
   assert.ok(data.items.every(r=>r.fileUrl.startsWith(rx)&&!r.fileUrl.includes('uploads')));
  }
  for(const role of ['other','stranger'])for(const suffix of ['','/visit-rx/file'])assert.equal((await request(rx+suffix,role)).status,403);
  for(const cookie of [false,true]){
   const response=await request(rx+'/visit-rx/file','assigned',null,'GET',cookie);
   assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/png');
   assert.match(response.headers.get('cache-control'),/no-store/);assert.equal(response.headers.get('x-content-type-options'),'nosniff');
   assert.ok(Buffer.from(await response.arrayBuffer()).equals(png));
  }
  assert.equal((await request(rx+'/visit-rx-other/file')).status,404);
  assert.equal((await request(rx+'/visit-rx-pdf/file')).headers.get('content-type'),'application/pdf');
  assert.deepEqual(await (await request('/api/bookings/visit-empty/prescriptions')).json(),{items:[]});
  const vital={bookingId:'visit-workflow',patientId:'ua',providerId:'visit-other',heartRate:72,bloodPressureSys:120,bloodPressureDia:80,notes:'Test entry'};
  const chart={status:'arrived',vitalsRecorded:{bloodPressure:'121/81 mmHg',pulseRate:'73 bpm',nurseNotes:'Test chart'}};
  for(const stage of ['arrived','in_progress']){
   await run('UPDATE bookings SET status=?,service_started_at=NOW() WHERE id=?',[stage,'visit-workflow']);
   assert.equal((await request('/api/bookings/visit-workflow/vitals')).status,403);
   assert.equal((await request('/api/bookings/visit-workflow/vitals','assigned',chart.vitalsRecorded,'PUT')).status,403);
   assert.equal((await request('/api/vitals?booking_id=visit-workflow')).status,403);
   const blocked=await request('/api/vitals','assigned',vital);assert.equal(blocked.status,403);assert.match((await blocked.json()).error,/Check-in OTP/);
   assert.equal((await request('/api/bookings/visit-workflow/status','assigned',{...chart,status:stage},'PATCH')).status,403);
   assert.equal((await request('/api/bookings/visit-workflow/status','assigned',{status:stage,notes:'Cannot bypass via notes'},'PATCH')).status,403);
   await assert.rejects(updateBookingItemStatus('visit-workflow','s','Completed','doc'),e=>e.statusCode===403);
  }
  assert.equal(Number((await read("SELECT COUNT(*) n FROM patient_vitals_history WHERE booking_id='visit-workflow'")).n),0);
  assert.equal((await request('/api/bookings/visit-workflow/start-service','assigned',{otp:'0000'})).status,403);
  const started=await request('/api/bookings/visit-workflow/start-service','assigned',{otp:'4827'});assert.equal(started.status,200);
  const live=(await started.json()).booking;assert.ok(live.checkinOtpVerifiedAt);assert.equal(live.status,'in_progress');
  const first=await read("SELECT checkin_otp_verified_at,service_started_at FROM bookings WHERE id='visit-workflow'");
  const again=await request('/api/bookings/visit-workflow/start-service','assigned',{otp:'4827'});assert.equal(again.status,200);
  assert.deepEqual(await read("SELECT checkin_otp_verified_at,service_started_at FROM bookings WHERE id='visit-workflow'"),first);
  assert.equal((await request('/api/vitals','other',vital)).status,404);
  assert.equal((await request('/api/vitals','assigned',vital)).status,201);
  assert.equal((await request('/api/bookings/visit-workflow/status','assigned',{...chart,status:'in_progress'},'PATCH')).status,200);
  assert.equal(Number((await read("SELECT COUNT(*) n FROM patient_vitals_history WHERE booking_id='visit-workflow' AND blood_pressure_sys IN (120,121)")).n),2);
  const canonical='/api/bookings/visit-workflow/vitals';
  assert.equal((await request(canonical,'other')).status,404);
  assert.equal((await request('/api/vitals?booking_id=visit-workflow','other')).status,403);
  const invalid=await request(canonical,'assigned',{pulse:'not-a-number'},'PUT');assert.equal(invalid.status,400);
  assert.equal((await invalid.json()).code,'INVALID_VITALS');
  const snapshot={bloodPressure:'126/83 mmHg',pulseRate:'79 bpm',temperature:'98.6 °F',spO2:'97%',bloodSugar:'106 mg/dL',nurseNotes:'Saved through the canonical visit endpoint'};
  for(const pulse of ['80 bpm','81 bpm']){
    const response=await request(canonical,'assigned',{...snapshot,pulseRate:pulse},'PUT');assert.equal(response.status,200);
    const result=(await response.json()).booking;assert.equal(result.vitalsRecorded.pulseRate,pulse);assert.equal(result.vitalsRecorded.bloodSugar,'106 mg/dL');
  }
  const reload=await request(canonical);assert.equal(reload.status,200);const reloaded=(await reload.json()).booking;
  assert.equal(reloaded.vitalsRecorded.pulseRate,'81 bpm');assert.equal(reloaded.vitalsRecorded.temperature,'98.6 °F');assert.equal(reloaded.vitalsRecorded.nurseNotes,snapshot.nurseNotes);
  assert.equal(Number((await read("SELECT datetime_precision n FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='patient_vitals_history' AND column_name='recorded_at'")).n),6);
  const numeric=await request('/api/vitals','assigned',{visit_id:'visit-workflow',bp_systolic:125,bp_diastolic:82,pulse:77,temperature_c:37,spo2:98,blood_sugar:104,notes:'Numeric aliases'});assert.equal(numeric.status,201);
  assert.equal((await (await request('/api/v1/bookings/visit-workflow/vitals')).json()).booking.vitalsRecorded.pulseRate,'77 bpm');
  assert.equal((await (await request('/api/vitals?booking_id=visit-workflow')).json()).vitals[0].bloodSugar,'104 mg/dL');
  console.log('Canonical/legacy vitals field mapping, gate, validation, microsecond ordering and fresh reload passed');
  // Assigned provider retains access throughout treatment and after completion.
  assert.equal((await request(rx+'/visit-rx/file')).status,200);
  await run("UPDATE bookings SET status='completed' WHERE id='visit-workflow'");
  assert.equal((await request(rx)).status,200);assert.equal((await request(rx+'/visit-rx/file')).status,200);
  assert.equal((await request('/api/v1/bookings/visit-workflow/prescriptions/visit-rx/file')).status,200);
  assert.equal((await request(rx+'/visit-rx/file','other')).status,403);
  assert.equal((await request(rx+'/visit-rx-pdf/file')).status,200);
  assert.equal((await request(rx+'/visit-rx-pdf/file','other')).status,403);
  assert.equal((await request(canonical,'assigned',snapshot,'PUT')).status,403);
  assert.equal((await request('/api/vitals','assigned',vital)).status,403);
  assert.ok((await request('/api/bookings/visit-workflow/status','assigned',{...chart,status:'completed'},'PATCH')).status>=400);
  await rm(file);assert.equal((await request(rx+'/visit-rx/file')).status,404);
  await run("UPDATE prescriptions SET file_url='/uploads/prescriptions/%2e%2e%2fsecret.png' WHERE id='visit-rx'");
  assert.equal((await request(rx+'/visit-rx/file')).status,422);
  await run("INSERT INTO bookings(id,patient_id,provider_id,scheduled_date,time_slot,status) VALUES('visit-backfill','pa','doc',CURRENT_DATE,'fixture','in_progress')");
  await run("INSERT INTO booking_otp_logs(booking_id,otp_purpose,otp_code,is_verified,expires_at,verified_at) VALUES('visit-backfill','start_service','4827',1,NOW(),DATE_SUB(NOW(),INTERVAL 1 HOUR))");
  const migration=await readFile(new URL('../database/migrations/019_checkin_gate.sql',import.meta.url),'utf8');
  await run('UPDATE bookings'+migration.split('UPDATE bookings')[1]);
  assert.ok((await read("SELECT checkin_otp_verified_at FROM bookings WHERE id='visit-backfill'")).checkin_otp_verified_at);
  assert.equal((await read("SELECT checkin_otp_verified_at FROM bookings WHERE id='visit-empty'")).checkin_otp_verified_at,null);
  // Independent confirmations in both orders, with all clinical write paths locked by patient confirmation.
  for(const id of ['both-provider-first','both-patient-first','both-concurrent'])await run("INSERT INTO bookings(id,patient_id,provider_id,scheduled_date,time_slot,status,start_service_otp,complete_service_otp,checkin_otp_verified_at,service_started_at,booking_items) VALUES(?,'pa','doc',CURRENT_DATE,'fixture','in_progress','4827','9351',NOW(),NOW(),'[]')",[id]);
  const confirm=(id,role,checkout=false)=>request('/api/bookings/'+id+(checkout?'/verify-checkout-otp':role==='patient'?'/complete-patient':'/complete-provider'),role,checkout?{otp:'9351'}:{});
  const providerFirst=await confirm('both-provider-first','assigned',true);assert.equal(providerFirst.status,200);
  const pending=(await providerFirst.json()).booking;assert.equal(pending.status,'awaiting_completion_confirmation');assert.equal(pending.isCompletedByPatient,false);assert.equal(pending.isCompletedByProvider,true);assert.equal(pending.serviceEndedAt,null);
  assert.equal((await request('/api/bookings/both-provider-first/vitals','assigned',snapshot,'PUT')).status,200);
  assert.equal((await request('/api/bookings/both-provider-first/status','assigned',{status:'awaiting_completion_confirmation',vitalsRecorded:snapshot},'PATCH')).status,200);
  const done=await confirm('both-provider-first','patient');assert.equal(done.status,200);assert.equal((await done.json()).status,'completed');
  for(const id of ['both-provider-first','both-patient-first']){
    if(id==='both-patient-first'){
      const response=await confirm(id,'patient');assert.equal(response.status,200);const pending=(await response.json());assert.equal(pending.status,'awaiting_completion_confirmation');assert.equal(pending.isCompletedByProvider,false);assert.equal(pending.isCompletedByPatient,true);
    }
    const denied=await request('/api/bookings/'+id+'/vitals','assigned',snapshot,'PUT');assert.equal(denied.status,403);assert.match((await denied.json()).error,/patient.*confirmed/i);
    assert.equal((await request('/api/vitals','assigned',{...vital,bookingId:id})).status,403);
    assert.equal((await request('/api/bookings/'+id+'/status','assigned',{status:'awaiting_completion_confirmation',vitalsRecorded:snapshot},'PATCH')).status,403);
    assert.equal((await request('/api/bookings/'+id+'/vitals')).status,200);
    const final=await confirm(id,'assigned',true);assert.equal(final.status,200);const finalBody=await final.json();assert.equal(finalBody.booking.status,'completed');assert.equal(finalBody.booking.isCompletedByPatient,true);assert.equal(finalBody.booking.isCompletedByProvider,true);assert.ok(finalBody.booking.serviceEndedAt);
    assert.equal(finalBody.alreadyCompleted,id==='both-provider-first');
    assert.equal((await confirm(id,'assigned',true)).status,200);
  }
  await Promise.all([confirm('both-concurrent','patient'),confirm('both-concurrent','assigned')]);
  assert.equal((await read("SELECT status FROM bookings WHERE id='both-concurrent'")).status,'completed');
  assert.equal(Number((await read("SELECT COUNT(*) n FROM booking_status_history WHERE booking_id='both-concurrent' AND to_status='completed'")).n),1);
  console.log('Independent provider/patient completion, editable waiting period, patient read-only lock and concurrent finalization passed');
  console.log('Migration 019 backfills verified OTP evidence and leaves unverified in-progress visits locked');
  console.log('Provider visits: assigned/completed Rx, bearer/cookie files, member isolation, forbidden access, persisted OTP gate and MySQL vitals passed');
 }finally{http.closeAllConnections();await new Promise(resolve=>http.close(resolve));await rm(file,{force:true});await rm(pdf,{force:true});}
}
