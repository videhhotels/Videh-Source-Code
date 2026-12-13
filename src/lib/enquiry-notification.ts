import { BUSINESS } from "@/lib/business";
import { clean, getTransport, isEmail, wrap, customerConfirmation } from "@/lib/mail";

export async function sendEnquiryNotification(b: Record<string, unknown>) {
  const name = clean(b.name, 100), phone = clean(b.phone, 15).replace(/\D/g, "");
  if (name.length < 2 || !/^[6-9]\d{9}$/.test(phone)) throw Error("Invalid enquiry");
  const email = clean(b.email, 254);
  const date = b.date_flexible ? "Not fixed yet" : clean(b.wedding_date, 10) || "Not given";
  const ceremonies = Array.isArray(b.ceremonies) ? b.ceremonies.map(c => clean(c, 40)).slice(0, 8).join(", ") : "";
  const rows: [string, string][] = [
    ["Name", name], ["Mobile", `+91 ${phone}`], ["Wedding date", date], ["Guests", clean(b.guests, 30)],
    ["Ceremonies", ceremonies], ["Town / block", clean(b.city, 60)], ["Budget", clean(b.budget, 40)],
    ["Venue", clean(b.venue_name, 120) || "Hotel Videh & Marriage Hall"],
  ];
  if (isEmail(email)) rows.push(["Email", email]);
  const note = String(b.message ?? "").trim().slice(0, 2000);
  if (note) rows.push(["Notes", note]);
  rows.push(["Came from", clean(b.source, 40)]);

  // Called only after a new enquiry is committed.
  const mail = getTransport();
  if (!mail) throw Error("Email not configured");
  try {
    await mail.transport.sendMail({
      from: mail.from, to: BUSINESS.email, ...(isEmail(email) ? { replyTo: email } : {}),
      subject: `New enquiry: ${name} · +91 ${phone} · ${clean(b.guests, 30)} guests · ${date}`,
      text: rows.map(([k, v]) => `${k}: ${v}`).join("\n"),
      html: wrap("New enquiry — Hotel Videh & Marriage Hall", rows, "Please call this guest back within one working day. Replying to this email reaches them directly if they gave an email address."),
    });
    // Automatic confirmation to the guest, if they gave an email. Fixed wording (no free text from the form)
    // and at most one per address every 10 minutes, so the form can't be used to send messages to strangers.
    let confirmed = false;
    if (isEmail(email)) {
      try {
        const c = customerConfirmation({ name, phone, date, guests: clean(b.guests, 30), ceremonies });
        await mail.transport.sendMail({ from: `"${BUSINESS.tradeName}" <${process.env.GMAIL_USER}>`, to: email, replyTo: BUSINESS.email, subject: c.subject, text: c.text, html: c.html });
        confirmed = true;
      } catch (e) { console.error("guest confirmation failed", e); }
    }
    return { confirmed };
  } catch (e) {
    console.error("enquiry mail failed", e);
    throw Error("Could not send notification");
  }
}
