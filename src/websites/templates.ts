import { randomUUID } from 'node:crypto';
import type { WebsiteBlock, WebsitePage, WebsiteTemplateId } from './types.js';
import { newWebsiteBlock } from './types.js';

export interface WebsiteTemplate {
  id: WebsiteTemplateId;
  name: string;
  description: string;
  pages: Array<{
    slug: string;
    title: string;
    metaDescription: string;
    blocks: Array<Omit<WebsiteBlock, 'id'> & { id?: string }>;
  }>;
}

function block(
  type: WebsiteBlock['type'],
  values: Partial<Omit<WebsiteBlock, 'id' | 'type'>> = {},
): Omit<WebsiteBlock, 'id'> & { id?: string } {
  return { ...newWebsiteBlock(type, ''), ...values, id: undefined };
}

const templates: WebsiteTemplate[] = [
  {
    id: 'professional-services',
    name: 'Professional services',
    description: 'Trust-led pages for consulting, finance, legal, and B2B service firms.',
    pages: [
      {
        slug: 'home',
        title: 'Home',
        metaDescription: 'Expert support to help your business move forward.',
        blocks: [
          block('hero', {
            eyebrow: 'A better way forward',
            heading: 'Make your next move with confidence',
            body: 'Practical expertise, clear advice, and a team that stays with you from plan to outcome.',
            ctaLabel: 'Talk to our team',
            ctaHref: '/contact',
          }),
          block('logo-strip', {
            heading: 'Trusted by teams who value good work',
            items: [
              { title: 'Add approved client name', body: '', meta: '' },
              { title: 'Add approved client name', body: '', meta: '' },
              { title: 'Add approved client name', body: '', meta: '' },
            ],
          }),
          block('feature-grid', {
            heading: 'Expertise, made practical',
            items: [
              { title: 'A clear plan', body: 'Know what matters, what comes next, and how progress will be measured.', meta: '' },
              { title: 'Senior attention', body: 'Work directly with people who understand your business and your goals.', meta: '' },
              { title: 'Lasting outcomes', body: 'Build capability that continues to deliver after the engagement ends.', meta: '' },
            ],
          }),
          block('testimonials', {
            heading: 'What our clients say',
            items: [{ title: 'Add a customer-approved quote', body: 'Add the speaker name and role', meta: 'Publish only with permission' }],
          }),
          block('cta', {
            heading: 'Let’s talk about what’s next',
            body: 'Tell us where you want to go. We’ll help you work out the best first step.',
            ctaLabel: 'Contact us',
            ctaHref: '/contact',
          }),
        ],
      },
      {
        slug: 'services',
        title: 'Services',
        metaDescription: 'Explore the services and expertise available to your team.',
        blocks: [
          block('hero', { heading: 'Services built around your goals', body: 'Start with the challenge. We’ll shape the right support around it.' }),
          block('feature-grid', {
            heading: 'How we can help',
            items: [
              { title: 'Strategy and planning', body: 'Turn priorities into a focused, achievable roadmap.', meta: '' },
              { title: 'Implementation support', body: 'Move from recommendation to results with hands-on support.', meta: '' },
              { title: 'Ongoing partnership', body: 'Build momentum with advice that adapts as your business changes.', meta: '' },
            ],
          }),
          block('cta', { heading: 'Find the right support', body: 'We’ll listen first, then recommend a practical way forward.', ctaLabel: 'Start a conversation', ctaHref: '/contact' }),
        ],
      },
      {
        slug: 'about',
        title: 'About',
        metaDescription: 'Meet the people and principles behind our work.',
        blocks: [
          block('hero', { heading: 'Good work starts with understanding', body: 'We combine deep experience with a straightforward, collaborative approach.' }),
          block('stats', {
            heading: 'Experience you can put to work',
            items: [
              { title: 'Add a verified result', body: 'Describe the measure and timeframe', meta: '' },
              { title: 'Add a verified result', body: 'Describe the measure and timeframe', meta: '' },
              { title: 'Add a verified result', body: 'Describe the measure and timeframe', meta: '' },
            ],
          }),
          block('split-content', { heading: 'People first. Outcomes always.', body: 'Our team brings different perspectives to every challenge. We make the complex easier to understand and stay accountable for the result.' }),
        ],
      },
      {
        slug: 'contact',
        title: 'Contact',
        metaDescription: 'Get in touch with our team.',
        blocks: [
          block('hero', { heading: 'Start a conversation', body: 'Share a little about what you need. We’ll get back to you with a useful next step.' }),
          block('contact', { heading: 'We’re here to help', body: 'Add your approved contact details and response time.', ctaLabel: '', ctaHref: '' }),
        ],
      },
    ],
  },
  {
    id: 'saas',
    name: 'Software and SaaS',
    description: 'Product-led storytelling for software, technology, and subscription businesses.',
    pages: [
      {
        slug: 'home',
        title: 'Home',
        metaDescription: 'Software that helps your team do its best work.',
        blocks: [
          block('hero', { eyebrow: 'Work smarter, together', heading: 'One platform. Less busywork.', body: 'Bring your team, workflows, and business data together so everyone can focus on meaningful work.', ctaLabel: 'See how it works', ctaHref: '/features' }),
          block('logo-strip', { heading: 'Chosen by teams building what’s next', items: [{ title: 'Add approved client name', body: '', meta: '' }, { title: 'Add approved client name', body: '', meta: '' }, { title: 'Add approved client name', body: '', meta: '' }] }),
          block('feature-grid', { heading: 'Everything your team needs to move faster', items: [{ title: 'One source of truth', body: 'Keep important work visible and information easy to find.', meta: '' }, { title: 'Automate the routine', body: 'Spend less time repeating tasks and more time improving outcomes.', meta: '' }, { title: 'Scale with confidence', body: 'Give every team the structure and visibility to grow well.', meta: '' }] }),
          block('stats', { heading: 'Progress you can measure', items: [{ title: 'Add a verified result', body: 'Describe the measurable outcome', meta: '' }, { title: 'Add a verified result', body: 'Describe the measurable outcome', meta: '' }, { title: 'Add a verified result', body: 'Describe the measurable outcome', meta: '' }] }),
          block('pricing', { heading: 'A plan for every stage', items: [{ title: 'Starter', body: 'Describe who this plan is for.', meta: 'Add your price' }, { title: 'Business', body: 'Describe who this plan is for.', meta: 'Add your price' }, { title: 'Enterprise', body: 'Describe who this plan is for.', meta: 'Contact us for pricing' }] }),
          block('cta', { heading: 'See what better work feels like', body: 'Start with a conversation. We’ll help you find the right fit.', ctaLabel: 'Book a demo', ctaHref: '/contact' }),
        ],
      },
      {
        slug: 'features',
        title: 'Features',
        metaDescription: 'Explore the tools that help your team work better.',
        blocks: [
          block('hero', { heading: 'A connected way to work', body: 'Give your people one place to plan, collaborate, and deliver.' }),
          block('feature-grid', { heading: 'Built for the way teams work', items: [{ title: 'Plan', body: 'Align priorities and make ownership clear.', meta: '' }, { title: 'Automate', body: 'Connect repeatable work with dependable workflows.', meta: '' }, { title: 'Measure', body: 'Understand progress with useful, timely reporting.', meta: '' }] }),
          block('split-content', { heading: 'Your tools should work together', body: 'Connect your existing systems and reduce the handoffs that slow your team down.' }),
        ],
      },
      {
        slug: 'about',
        title: 'About',
        metaDescription: 'Learn about our mission and the team behind the product.',
        blocks: [
          block('hero', { heading: 'Technology should make work more human', body: 'We build tools that help people spend less time managing work and more time making a difference.' }),
          block('testimonials', { heading: 'Built with our customers', items: [{ title: 'Add a customer-approved quote', body: 'Add the speaker name and role', meta: 'Publish only with permission' }] }),
        ],
      },
      {
        slug: 'contact',
        title: 'Contact',
        metaDescription: 'Talk with our team about your goals.',
        blocks: [
          block('hero', { heading: 'Let’s find your best next step', body: 'Tell us what you’re trying to improve. We’ll show you what’s possible.' }),
          block('contact', { heading: 'Talk to a product expert', body: 'Add your approved sales contact details and response time.', ctaLabel: '', ctaHref: '' }),
        ],
      },
    ],
  },
  {
    id: 'agency',
    name: 'Agency and portfolio',
    description: 'A confident, visual showcase for agencies, studios, and creative teams.',
    pages: [
      {
        slug: 'home',
        title: 'Home',
        metaDescription: 'Independent thinking and thoughtful work for ambitious brands.',
        blocks: [
          block('hero', { eyebrow: 'Independent studio', heading: 'Make your next big idea matter', body: 'We help ambitious teams turn clear thinking into brands, products, and experiences people remember.', ctaLabel: 'View our work', ctaHref: '/work' }),
          block('case-studies', { heading: 'Selected work', items: [{ title: 'Add a project title', body: 'Summarize the approved work and outcome.', meta: 'Add client name with permission' }, { title: 'Add a project title', body: 'Summarize the approved work and outcome.', meta: 'Add client name with permission' }, { title: 'Add a project title', body: 'Summarize the approved work and outcome.', meta: 'Add client name with permission' }] }),
          block('feature-grid', { heading: 'Small senior teams. Meaningful outcomes.', items: [{ title: 'Find the signal', body: 'Research and strategy that gives your team a clear direction.', meta: '' }, { title: 'Create with intent', body: 'Distinctive design built to work across every touchpoint.', meta: '' }, { title: 'Make it real', body: 'Thoughtful delivery that keeps quality high from concept to launch.', meta: '' }] }),
          block('cta', { heading: 'Have a good challenge for us?', body: 'We’d love to hear what you’re working on.', ctaLabel: 'Start a project', ctaHref: '/contact' }),
        ],
      },
      {
        slug: 'work',
        title: 'Work',
        metaDescription: 'Selected projects and client outcomes.',
        blocks: [
          block('hero', { heading: 'A selection of our work', body: 'Different challenges, thoughtful collaborations, and outcomes that make a difference.' }),
          block('case-studies', { heading: 'Featured projects', items: [{ title: 'Add a project title', body: 'Summarize the approved work and outcome.', meta: 'Add client name with permission' }, { title: 'Add a project title', body: 'Summarize the approved work and outcome.', meta: 'Add client name with permission' }, { title: 'Add a project title', body: 'Summarize the approved work and outcome.', meta: 'Add client name with permission' }] }),
        ],
      },
      {
        slug: 'about',
        title: 'About',
        metaDescription: 'Meet the people behind our independent creative studio.',
        blocks: [
          block('hero', { heading: 'Curious by nature. Serious about the work.', body: 'We bring strategy, design, and technology together to make useful, lasting things.' }),
          block('stats', { heading: 'A small team with a wide reach', items: [{ title: 'Add a verified result', body: 'Describe the measure and timeframe', meta: '' }, { title: 'Add a verified result', body: 'Describe the measure and timeframe', meta: '' }, { title: 'Add a verified result', body: 'Describe the measure and timeframe', meta: '' }] }),
        ],
      },
      {
        slug: 'contact',
        title: 'Contact',
        metaDescription: 'Start a conversation about your next project.',
        blocks: [
          block('hero', { heading: 'Let’s make something meaningful', body: 'Share the opportunity, the challenge, or the rough idea. We’ll take it from there.' }),
          block('contact', { heading: 'Get in touch', body: 'Add your approved contact details and response time.', ctaLabel: '', ctaHref: '' }),
        ],
      },
    ],
  },
  {
    id: 'local-business',
    name: 'Local business',
    description: 'Approachable, location-friendly pages for service and neighborhood businesses.',
    pages: [
      {
        slug: 'home',
        title: 'Home',
        metaDescription: 'Friendly local service, thoughtfully delivered.',
        blocks: [
          block('hero', { eyebrow: 'Proudly serving our community', heading: 'Good service. Right around the corner.', body: 'Friendly experts, clear options, and thoughtful work you can count on.', ctaLabel: 'Get in touch', ctaHref: '/contact' }),
          block('feature-grid', { heading: 'Here when you need us', items: [{ title: 'Local expertise', body: 'Advice from people who know the community and the work.', meta: '' }, { title: 'Clear, fair pricing', body: 'Know what to expect before work begins.', meta: '' }, { title: 'Service you can trust', body: 'We take care of the details and stand behind our work.', meta: '' }] }),
          block('testimonials', { heading: 'What customers say', items: [{ title: 'Add a customer-approved review', body: 'Add the reviewer name or approved attribution', meta: 'Publish only with permission' }] }),
          block('contact', { heading: 'Visit or call us', body: 'Add your real address, opening hours, and phone number.', ctaLabel: '', ctaHref: '' }),
        ],
      },
      {
        slug: 'services',
        title: 'Services',
        metaDescription: 'Explore our local services and how we can help.',
        blocks: [
          block('hero', { heading: 'Thoughtful service, from start to finish', body: 'Tell us what you need. We’ll explain your options and help you choose what works.' }),
          block('feature-grid', { heading: 'What we do', items: [{ title: 'Consultation', body: 'A friendly conversation to understand what matters to you.', meta: '' }, { title: 'Professional service', body: 'Experienced people, quality materials, careful work.', meta: '' }, { title: 'Ongoing care', body: 'Follow-up support to help you get the most from your service.', meta: '' }] }),
        ],
      },
      {
        slug: 'about',
        title: 'About',
        metaDescription: 'A little about our team and our local business.',
        blocks: [
          block('hero', { heading: 'A local team that cares about the details', body: 'We started with a simple idea: do good work, treat people well, and be proud of what we put our name on.' }),
          block('split-content', { heading: 'Part of this community', body: 'We are proud to work with local households and businesses. Our reputation is built one thoughtful interaction at a time.' }),
        ],
      },
      {
        slug: 'contact',
        title: 'Contact',
        metaDescription: 'Find our business and get in touch.',
        blocks: [
          block('hero', { heading: 'We’re easy to reach', body: 'Call, email, or visit. We’ll help you figure out what you need.' }),
          block('contact', { heading: 'Get in touch', body: 'Add your real address, opening hours, and approved contact details.', ctaLabel: '', ctaHref: '' }),
        ],
      },
    ],
  },
];

export function listWebsiteTemplates(): WebsiteTemplate[] {
  return templates;
}

export function getWebsiteTemplate(id: WebsiteTemplateId): WebsiteTemplate {
  const template = templates.find((item) => item.id === id);
  if (!template) throw new Error(`Unknown website template: ${id}`);
  return template;
}

export function createTemplatePages(id: WebsiteTemplateId): WebsitePage[] {
  return getWebsiteTemplate(id).pages.map((page) => {
    const blocks: WebsiteBlock[] = page.blocks.map(({ id: blockId, ...item }) => ({
      ...item,
      id: blockId || randomUUID(),
    }));
    return {
      id: randomUUID(),
      slug: page.slug,
      title: page.title,
      metaTitle: page.title,
      metaDescription: page.metaDescription,
      draftBlocks: blocks,
      publishedBlocks: null,
      status: 'draft',
      publishedAt: null,
    };
  });
}
