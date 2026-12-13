import { NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { BUSINESS } from "@/lib/business";
import { HALL_PHOTOS_TAG } from "@/lib/hall-photos";

export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token || token.length > 4000) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return NextResponse.json({ error: "Supabase is unavailable." }, { status: 503 });

  try {
    const response = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: key, Authorization: `Bearer ${token}` },
      cache: "no-store", signal: AbortSignal.timeout(5000),
    });
    if (response.status === 401 || response.status === 403) {
      return NextResponse.json({ error: "Sign in again." }, { status: 401 });
    }
    if (!response.ok) return NextResponse.json({ error: "Could not verify staff access." }, { status: 502 });

    const user = await response.json();
    if (user.email?.toLowerCase() !== BUSINESS.email.toLowerCase()) {
      return NextResponse.json({ error: "Staff access required." }, { status: 403 });
    }

    revalidateTag(HALL_PHOTOS_TAG, { expire: 0 });
    revalidatePath("/");
    revalidatePath("/hall");
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Could not refresh the public gallery." }, { status: 502 });
  }
}
