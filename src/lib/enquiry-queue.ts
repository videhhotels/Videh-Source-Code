import { sendEnquiryNotification } from "@/lib/enquiry-notification";
type Job = { id: string; lease: string; lead: Record<string, unknown> };

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const secret = process.env.ENQUIRY_API_SECRET;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!secret || !base || !key) throw Error("Queue not configured");
  const res = await fetch(`${base}/rest/v1/rpc/${name}`, { method:"POST",headers:{apikey:key,"Content-Type":"application/json"},body:JSON.stringify({p_secret:secret,...args}),cache:"no-store",signal:AbortSignal.timeout(5000) });
  if (!res.ok) throw Error("Queue RPC failed");
  return await res.json() as T;
}
export async function processEnquiryNotification(id: string | null) {
  const job = await rpc<Job | null>("claim_enquiry_notification",{p_id:id});
  if (!job) return false;
  let ok = false;
  try { await sendEnquiryNotification(job.lead); ok = true; }
  catch { console.error("Notification send failed; queued for retry"); }
  await rpc<boolean>("finish_enquiry_notification",{p_id:job.id,p_lease:job.lease,p_ok:ok});
  return true;
}
