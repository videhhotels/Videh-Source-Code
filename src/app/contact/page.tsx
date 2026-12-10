import { JsonLd, breadcrumbs, pageMeta, venueSchema } from "@/lib/site";
import { Mail, MapPin, Clock, Phone } from "lucide-react";
import InfoPage from "@/components/InfoPage";
import ContactForm from "@/components/ContactForm";
import BusinessDetails from "@/components/BusinessDetails";
import { BUSINESS as B } from "@/lib/business";

export const metadata = pageMeta({
  title: "Contact Us – Call, Email or Send a Message",
  description: "Contact Hotel Videh & Marriage Hall: Khesra No. 2083, Ranti Road, near Gumti No. 13, Madhubani, Bihar 847211. Call, email or send us a message.",
  path: "/contact",
});

export default function ContactPage({ searchParams }: { searchParams: { topic?: string } }) {
  return <InfoPage eyebrow="Contact" title="Talk to us." intro="Planning a wedding? The quickest way is our enquiry form. For anything else, write to us here.">
    <JsonLd data={[venueSchema(), breadcrumbs([["Contact", "/contact"]])]} />
    <div className="contact-layout">
      <ContactForm />
      <aside className="contact-info">
        <div><Phone size={20} /><span><strong>Call us</strong><a href={`tel:${B.phone}`}>{B.phoneDisplay}</a></span></div>
        <div><Mail size={20} /><span><strong>Email</strong><a href={`mailto:${B.email}`}>{B.email}</a></span></div>
        <div><MapPin size={20} /><span><strong>Visit us</strong>{B.addressOneLine}</span></div>
        <div><Clock size={20} /><span><strong>Hours</strong>Monday to Saturday, 10 am to 7 pm</span></div>
        <BusinessDetails />
      </aside>
    </div>
  </InfoPage>;
}
