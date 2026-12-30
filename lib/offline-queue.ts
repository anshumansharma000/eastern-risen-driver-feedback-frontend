import type { SubmitFeedbackRequest, SubmissionReceipt } from "./contracts.ts";
import { ApiError, apiRequest, isRetryable } from "./api.ts";
import { backoffDelay } from "./retry-policy.ts";

export type QueueState = "WAITING" | "SYNCING" | "NEEDS_ATTENTION";
export interface QueuedFeedback { id:string; token:string; envelope:SubmitFeedbackRequest; createdAt:string; attempts:number; state:QueueState; nextAttemptAt:string; lastErrorCode?:string }
export interface QueueSummary { count:number; oldestAt:string|null; needsAttention:number; nextAttemptAt:string|null }
const DB="eastern-risen-feedback"; const STORE="pending-submissions";
function openDb():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{const request=indexedDB.open(DB,1);request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE,{keyPath:"id"})};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})}
async function transaction<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, resolve: (value:T)=>void, reject: (reason?:unknown)=>void)=>void): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error);
      work(tx.objectStore(STORE), result => { value = result; }, reject);
    });
  } finally {
    db.close();
  }
}
export async function enqueue(token:string,envelope:SubmitFeedbackRequest){const item:QueuedFeedback={id:envelope.clientSubmissionId,token,envelope:{...envelope,submissionMode:"OFFLINE_SYNC"},createdAt:new Date().toISOString(),attempts:0,state:"WAITING",nextAttemptAt:new Date().toISOString()};return transaction<void>("readwrite",(store,resolve,reject)=>{const req=store.put(item);req.onsuccess=()=>resolve();req.onerror=()=>reject(req.error)})}
export async function listQueued(){return transaction<QueuedFeedback[]>("readonly",(store,resolve,reject)=>{const req=store.getAll();req.onsuccess=()=>resolve(req.result as QueuedFeedback[]);req.onerror=()=>reject(req.error)})}
async function put(item:QueuedFeedback){return transaction<void>("readwrite",(store,resolve,reject)=>{const req=store.put(item);req.onsuccess=()=>resolve();req.onerror=()=>reject(req.error)})}
async function remove(id:string){return transaction<void>("readwrite",(store,resolve,reject)=>{const req=store.delete(id);req.onsuccess=()=>resolve();req.onerror=()=>reject(req.error)})}
export async function queueSummary(): Promise<QueueSummary> {
  const items = await listQueued();
  const nextAttemptAt = items.filter(item => item.state !== "NEEDS_ATTENTION")
    .map(item => item.nextAttemptAt).sort()[0] ?? null;
  return {
    count: items.length,
    oldestAt: items.map(item => item.createdAt).sort()[0] ?? null,
    needsAttention: items.filter(item => item.state === "NEEDS_ATTENTION").length,
    nextAttemptAt,
  };
}
export async function syncQueuedFeedback(item:QueuedFeedback):Promise<QueuedFeedback|null> {
  try {
    await apiRequest<{data:SubmissionReceipt}>("/api/v1/passenger/feedback/submissions",{method:"POST",passengerToken:item.token,body:JSON.stringify(item.envelope),timeoutMs:15000});
    return null;
  } catch(error) {
    const attempts=item.attempts+1;
    const retry=isRetryable(error)&&attempts<8;
    const delay = Math.max(backoffDelay(attempts), error instanceof ApiError ? error.retryAfterMs ?? 0 : 0);
    return {...item,attempts,state:retry?"WAITING":"NEEDS_ATTENTION",nextAttemptAt:new Date(Date.now()+delay).toISOString(),lastErrorCode:error instanceof ApiError?error.code:"UNKNOWN"};
  }
}
async function processQueue(retryAttention: boolean) {
  if (!navigator.onLine) return queueSummary();
  for (const item of await listQueued()) {
    if (!navigator.onLine) break;
    if (item.state === "NEEDS_ATTENTION" && !retryAttention) continue;
    if (Date.parse(item.nextAttemptAt) > Date.now()) continue;
    await put({...item, state:"SYNCING"});
    const pending = await syncQueuedFeedback(item);
    if (pending) await put(pending);
    else await remove(item.id);
  }
  return queueSummary();
}

let activeSync: Promise<QueueSummary> | undefined;
export function syncQueue(retryAttention = false) {
  if (activeSync) return activeSync;
  const run = () => processQueue(retryAttention);
  // Web Locks adopts the async callback result, even though the DOM type nests promises.
  activeSync = (navigator.locks
    ? navigator.locks.request("feedback-submission-sync", run).then(result => result)
    : run()
  ).finally(() => { activeSync = undefined; });
  return activeSync;
}
