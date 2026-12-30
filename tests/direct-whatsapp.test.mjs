import test from "node:test";
import assert from "node:assert/strict";
import { deliveryLabel, recipientsFor, sendInvitations } from "../lib/direct-whatsapp.ts";

test("provider status distinguishes request acceptance, delivery and uncertainty", () => {
  assert.equal(deliveryLabel("queued"), "Queued by Twilio");
  assert.equal(deliveryLabel("sent"), "Sent · awaiting delivery");
  assert.equal(deliveryLabel("delivered"), "Delivered");
  assert.equal(deliveryLabel("read"), "Read");
  assert.equal(deliveryLabel("undelivered"), "Undelivered");
  assert.match(deliveryLabel("unknown"), /check before retrying/);
});

const a="+919000000001", b="+919000000002";
test("direct invitations validate all group numbers and restrict individual sends",()=>{
  assert.deepEqual(recipientsFor(a,b,false),[a]);
  assert.deepEqual(recipientsFor(a,b+",invalid",true),[]);
  assert.deepEqual(recipientsFor(a,b+"\n"+a+","+b,true),[a,b]);
});
test("each distinct recipient gets one authenticated request and a separate status",async t=>{
  const calls=[], results=[];
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    calls.push({url,init,body:JSON.parse(init.body)});
    return Response.json({data:{status:"queued",duplicate:calls.length===2}});
  });
  await sendInvitations("eng",a,b+","+a,true,(...r)=>results.push(r));
  assert.deepEqual(results,[[a,"Queued by Twilio"],[b,"Already requested · Queued by Twilio"]]);
  assert.deepEqual(calls.map(c=>c.body.phone),[a,b]);
  assert.notEqual(calls[0].body.requestId,calls[1].body.requestId);
  for(const {url,init,body} of calls){
    assert.ok(url.endsWith("/api/v1/admin/engagements/eng/send-whatsapp"));
    assert.equal(init.credentials,"include");
    assert.equal(init.method,"POST");
    assert.equal(body.passengerPhone,a);
    assert.equal(body.consent,true);
    assert.equal(body.group,true);
  }
});
test("network uncertainty stops the batch without retry or manual fallback",async t=>{
  const request=t.mock.method(globalThis,"fetch",async()=>{throw Error("offline")});
  const results=[];
  await sendInvitations("eng",a,b,true,(...r)=>results.push(r));
  assert.equal(request.mock.callCount(),1);
  assert.match(results[0][1],/Check history/);
});
