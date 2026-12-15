'use client';

import { useState } from 'react';
import { EnquiryForm } from '@/components/public/Actions';
import { Sheet } from '@/components/ds/Sheet';
import { buttonClass, type DsButtonVariant } from '@/components/ds/Button';

/**
 * "Volunteer with us": the existing volunteering enquiry (unchanged), opened
 * in a sheet instead of sitting as a long form on the page.
 */
export function VolunteerSheet({ whatsappHref, label = 'Volunteer with us', variant = 'primary', className }: { whatsappHref: string; label?: string; variant?: DsButtonVariant; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={buttonClass({ variant, size: 'lg', className })}>
        {label}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Volunteer with WSC" description="Tell us how you would like to help. We reply on WhatsApp or by email." desktop="side" size="lg">
        {/* The enquiry form keeps its own (light) styling, so it sits on a light panel in either theme. */}
        <div data-theme="light" className="rounded-ds-md bg-ds-surface-raised p-1 text-ds-ink">
          <EnquiryForm
            type="VOLUNTEER"
            subjectType="IMPACT"
            subjectTitle="Volunteering with WSC"
            heading="Volunteer with us"
            messagePlaceholder="What would you like to help with? Any skills, and when you are free."
            extraFields={[{ name: 'skills', label: 'Skills (optional)', placeholder: 'Teaching, first aid, photography…' }]}
            whatsappHref={whatsappHref}
          />
        </div>
      </Sheet>
    </>
  );
}
