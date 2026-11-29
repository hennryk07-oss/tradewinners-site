export type FactoryTemplateId =
  | 'deriv-terminal'
  | 'smarttrader-dashboard'
  | 'ai-trading-workspace'
  | 'digit-analysis'
  | 'volatility-trading'
  | 'automated-bot'
  | 'deriv-analysis-suite'
  | 'signals-analysis';

type TemplateBlock = {
  type: 'hero' | 'feature-grid' | 'cta' | 'text' | 'footer';
  heading?: string;
  body?: string;
  buttonLabel?: string;
  buttonUrl?: string;
  items?: string[];
};

type TemplateDefinition = {
  id: FactoryTemplateId;
  name: string;
  category: string;
  description: string;
  features: string[];
  primaryColor: string;
  backgroundColor: string;
  fontFamily: 'system' | 'inter' | 'serif';
  blocks: TemplateBlock[];
};

const definitions: TemplateDefinition[] = [
  {
    id: 'deriv-terminal',
    name: 'Deriv Trading Terminal',
    category: 'Trading terminal',
    description: 'A clean trading-site foundation for market overview, account access and trading education.',
    features: ['Market overview', 'Account connection area', 'Trading workspace callout'],
    primaryColor: '#d7b967',
    backgroundColor: '#10110f',
    fontFamily: 'system',
    blocks: [
      { type: 'hero', heading: 'Your markets. Your workspace.', body: 'Bring your Deriv market tools and trading resources together in one clear workspace.', buttonLabel: 'Explore workspace', buttonUrl: '#workspace' },
      { type: 'feature-grid', heading: 'Tra --- TRUNCATED --- 12,731 chars