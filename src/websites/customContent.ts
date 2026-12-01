import postcss from 'postcss';
import sanitizeHtml from 'sanitize-html';

const allowedTags = [
  'a', 'blockquote', 'br', 'code', 'div', 'em', 'h2', 'h3', 'h4', 'hr',
  'li', 'ol', 'p', 'pre', 'span', 'strong', 'ul',
];

export function sanitizeWebsiteHtml(value: string): string {
  return sanitizeHtml(value, {
    allowedTags,
    allowedAttributes: {
      a: ['href', 'title'],
      '*': ['class'],
    },
    allowedClasses: {
      '*': [/^custom-[a-z0-9_-]+$/i],
    },
    allowedSchemes: ['https', 'mailto', 'tel'],
    transformTags: {
      a: (tagName, attributes) => ({
        tagName,
        attribs: {
          ...attributes,
          rel: 'nofollow noopener noreferrer',
        },
      }),
    },
  });
}

const allowedCssProperties = new Set([
  'background-color',
  'border',
  'border-color',
  'border-radius',
  'color',
  'display',
  'font-size',
  'font-weight',
  'gap',
  'line-height',
  'margin',
  'max-width',
  'padding',
  'text-align',
]);

export function sanitizeWebsiteCss(value: string): string {
  const root = postcss.parse(value, { from: undefined });
  root.walkComments((comment) => {
    comment.remove();
  });
  root.walkAtRules((rule) => {
    throw rule.error('CSS at-rules are not allowed in custom website content');
  });
  root.each((node) => {
    if (node.type !== 'rule') {
      throw node.error('Only scoped CSS rules are allowed in custom website content');
    }
  });
  root.walkRules((rule) => {
    const selectors = rule.selector.split(',').map((selector) => selector.trim());
    const safeSelector =
      /^\.custom-content(?:[.:][a-z][a-z0-9_-]*)*(?:\s+(?:[a-z][a-z0-9-]*|\.custom-[a-z0-9_-]+)(?:[.:][a-z][a-z0-9_-]*)*)*$/i;
    if (selectors.some((selector) => !safeSelector.test(selector))) {
      throw rule.error('Custom CSS selectors must be scoped to .custom-content');
    }
    rule.walkDecls((declaration) => {
      const property = declaration.prop.toLowerCase();
      const normalizedValue = declaration.value.toLowerCase();
      if (
        !allowedCssProperties.has(property) ||
        !/^[a-z0-9\s#%,.()+/-]+$/i.test(declaration.value) ||
        /\b(?:url|expression|var|attr|behavior|binding)\b/.test(normalizedValue)
      ) {
        throw declaration.error(`CSS property "${property}" is not allowed in custom website content`);
      }
    });
  });
  return root.toString();
}
