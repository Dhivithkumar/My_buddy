export interface ServicePresetDefinition {
  code: string;
  name: string;
  description: string;
  priceFrom: number | null;
}

export const SERVICE_PRESETS: readonly ServicePresetDefinition[] = [
  {
    code: 'business_website',
    name: 'Business Website Development',
    description:
      'Mobile-friendly business website with clear services, location details, WhatsApp button, and enquiry form.',
    priceFrom: null,
  },
  {
    code: 'website_redesign',
    name: 'Website Redesign & Speed Fix',
    description:
      'Modernize outdated websites with HTTPS security, mobile responsiveness, faster loading, and clearer conversion paths.',
    priceFrom: null,
  },
  {
    code: 'ecommerce_setup',
    name: 'E-Commerce Store Development',
    description:
      'Online product catalog, shopping cart, and online payment/checkout setup for retail and wholesale businesses.',
    priceFrom: null,
  },
  {
    code: 'booking_system',
    name: 'Booking & Appointment System',
    description:
      'Online appointment booking, table reservation, or slot scheduling integrated directly into the website.',
    priceFrom: null,
  },
  {
    code: 'lead_gen_enquiries',
    name: 'Enquiry & Lead Capture Setup',
    description:
      'Structured quote/RFQ forms, click-to-call, and WhatsApp lead routing so visitors turn into customer enquiries.',
    priceFrom: null,
  },
  {
    code: 'web_application',
    name: 'Custom Web Application',
    description:
      'Custom client portals, inventory workflows, and business dashboards tailored to company operations.',
    priceFrom: null,
  },
  {
    code: 'automation_ai',
    name: 'Automation & AI Workflow Setup',
    description:
      'Automated enquiry routing, CRM follow-ups, and practical AI workflow integrations for small teams.',
    priceFrom: null,
  },
];
