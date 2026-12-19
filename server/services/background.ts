import {reconcilePayments} from './paymentReconciliation.ts';
import {processScheduledVisits} from './scheduling.ts';
import {registerJob,enqueuePeriodic,runOneJob} from './jobs.ts';
import {processSafetyQueue} from './notificationService.ts';
import {processExpiredDispatches} from './dispatchService.ts';
import {operations} from './operations.ts';
import {queryAll,withConnection,executeStmt} from '../db.ts';
registerJob('dispatch',async()=>{await processScheduledVisits();await processExpiredDispatches(0)});
registerJob('safety',async()=>{if(!await processSafetyQueue())throw Error('Delivery deferred')});
registerJob('metrics',async()=>{
 const data=await operations();
 await withConnection(async c=>{
  await executeStmt(c,'INSERT INTO metric_snapshots(data) VALUES(?)',[JSON.stringify(data)]);
  await executeStmt(c,'DELETE FROM metric_snapshots WHERE measured_at<NOW()-INTERVAL 30 DAY');
  await executeStmt(c,"DELETE FROM background_jobs WHERE interval_seconds=0 AND state='DONE' AND updated_at<NOW()-INTERVAL 7 DAY");
 });
});
registerJob('payments',reconcilePayments);

let initialized=false,initializing:Promise<void>|undefined,stopped=false;
const active=new Set<Promise<unknown>>();
export async function backgroundCycle(){
 if(stopped)return;
 try{
  if(!initialized){
   initializing??=(async()=>{
    for(const [kind,interval] of [['dispatch',3],['safety',3],['payments',30],['metrics',60]] as const)await enqueuePeriodic(kind,interval);
    initialized=true;
   })().finally(()=>{initializing=undefined});
   await initializing;
  }
  // A slow gateway occupies one slot. Dispatch and safety remain runnable on the next tick.
  while(!stopped&&active.size<4){
   const task=runOneJob().catch(()=>{console.warn(JSON.stringify({event:'background_job_failed'}))}).finally(()=>active.delete(task));
   active.add(task);
  }
 }catch{console.warn(JSON.stringify({event:'background_cycle_failed'}))}
}
export async function stopBackground(){stopped=true;await initializing;await Promise.allSettled([...active]);}
