import { NextResponse, after } from "next/server";
import { createHmac } from "node:crypto";

export const runtime = "nodejs";
export const maxDuration = 30;
const response = (status: number, error: string) => NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store", ...(status === 429 ? { "Retry-After": "60" } : {}) } });
const text = (v: unknown, max: number) => typeof v === "string" && v.trim().length <= max ? v.trim() : null;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ceremonies = ["Tilak", "Haldi & Matkor", "Vivah", "Reception", "Chaturthi"];
async function readBody(req: Request) {
  if (!req.body) throw Error("missing");
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, raw = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16000) { await reader.cancel(); throw Error("large"); }
      raw += decoder.decode(value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode());
  } finally { reader.releaseLock(); }
}

export async function POST(req: Request) {
  const secret = process.env.ENQUIRY_API_SECRET;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!secret || !url || !key) return response(503, "Enquiries are temporarily unavailable.");
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, "JSON required.");
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (origin && origin !== `https://${host}` && origin !== `http://${host}`) return response(403, "Origin not allowed.");
  let b: Record<string, unknown>;
  try { b = await readBody(req); } catch(e) { return response(e instanceof Error && e.message === "large" ? 413 : 400, "Invalid request."); }
  if (!b || typeof b !== "object" || Array.isArray(b)) return response(400, "Invalid request.");
  const id = req.headers.get("idempotency-key") || "";
  const name = text(b.name,100), phone = text(b.phone,10), email = text(b.email,254);
  const date = text(b.wedding_date,10);
  const flexible = b.date_flexible === true;
  if (!uuid.test(id) || !name || name.length < 2 || !phone || !/^[6-9]\d{9}$/.test(phone) ||
      !email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || b.consent !== true ||
      (!flexible && (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10) !== date || date < new Date().toLocaleDateString("en-CA", { timeZone:"Asia/Kolkata" }))) ||
      !Array.isArray(b.ceremonies) || b.ceremonies.length > 5 || !b.ceremonies.every(c => typeof c === "string" && ceremonies.includes(c))) return response(400,"Please check the enquiry details.");
  if (b.company) return response(400,"Invalid enquiry.");
  const lead = { name, phone, email: email.toLowerCase(), wedding_date:flexible ? null : date, date_flexible:flexible,
    city:text(b.city,60), guests:text(b.guests,30), ceremonies:[...new Set(b.ceremonies)], budget:text(b.budget,40),
    message:text(b.message,2000), venue_id:text(b.venue_id,100), venue_name:text(b.venue_name,120), source:text(b.source,40),
    page_url:text(b.page_url,500), consent:true };
  const ip = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const ipHash = createHmac("sha256",secret).update(ip).digest("hex");
  const payload = JSON.stringify({p_secret:secret,p_id:id,p_ip_hash:ipHash,p_data:lead});
  let result: {status?:string} | undefined;
  try {
    const res = await fetch(`${url}/rest/v1/rpc/submit_enquiry_secure`, {method:"POST",headers:{apikey:key,"Content-Type":"application/json"},body:payload,cache:"no-store",signal:AbortSignal.timeout(8000)});
    if (!res.ok) { console.error("Secure enquiry database response",res.status); return response(503,"Could not confirm your enquiry. Please retry."); }
    result = await res.json();
  } catch { return response(503,"Could not confirm your enquiry. Please retry."); }
  if(result?.status==="limited") return response(429,"Too many enquiries. Please try again later.");
  if(result?.status==="conflict") return response(409,"The enquiry changed. Please submit it again.");
  if(result?.status==="invalid") return response(400,"Invalid enquiry.");
  if(result?.status!=="created" && result?.status!=="duplicate") return response(503,"Could not confirm your enquiry. Please retry.");
  if(result.status==="created") {
    // The persisted enquiry is the source of truth. Email is best-effort and never blocks the response.
    after(async () => {
      try {
        const { sendEnquiryNotification } = await import("@/lib/enquiry-notification");
        await sendEnquiryNotification(lead);
      } catch { console.error("Enquiry notification failed"); }
    });
  }
  return NextResponse.json({ok:true}, {headers:{"Cache-Control":"no-store"}});
}
