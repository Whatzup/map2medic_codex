import {JSDOM} from 'jsdom';import assert from 'node:assert/strict';import {setTimeout as wait} from 'node:timers/promises';
import {navigationBundle} from './provider-navigation-fixture.mjs';
const js=await navigationBundle();
async function until(fn){for(let i=0;i<100;i++){const result=fn();if(result)return result;await wait(20)}throw Error('Patient completion state was not reached')}
const {window:w}=new JSDOM('<div id="root"></div>',{url:'https://fixture.test/patient-completion',runScripts:'outside-only'});
w.scrollTo=()=>{};const calls=[];
w.fetch=async(url,init)=>{const path=new URL(url,w.location.href).pathname;calls.push({path,method:init?.method});return Response.json({id:'patient-visit',completeServiceOtp:'9351',status:'awaiting_completion_confirmation',isCompletedByPatient:true,isCompletedByProvider:false,serviceName:'Test service',bookingItems:[],vitalsRecorded:{}})};
w.eval(js);
try{
 const button=await until(()=>Array.from(w.document.querySelectorAll('button')).find(b=>b.textContent.includes('Confirm My Completion')));
 assert.ok(!w.document.body.textContent.includes('120/80'));
 button.click();await until(()=>calls.some(c=>c.path.endsWith('/complete-patient'))&&w.document.body.textContent.includes('Confirmed by Patient'));
 assert.deepEqual(calls.filter(c=>['POST','PUT','PATCH','DELETE'].includes(c.method)),[{path:'/api/bookings/patient-visit/complete-patient',method:'POST'}]);
 assert.ok(w.document.querySelector('[data-testid="checkout-visit-otp-card"]'),'Patient can still provide checkout OTP while awaiting the provider');
 assert.ok(!Array.from(w.document.querySelectorAll('button')).some(b=>b.textContent.includes('Confirm My Completion')&&!b.disabled));
 console.log('Patient confirmation DOM passed: separate completion API, no provider-only clinical write, no fabricated vitals');
}finally{w.close()}
