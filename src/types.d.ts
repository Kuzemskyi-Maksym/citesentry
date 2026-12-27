declare module '@citation-js/core' {
  export class Cite {
    constructor(data: unknown);
    format(type: 'bibliography', options: { format: 'text'; template: string; lang: string; asEntryArray: true }): [string, string][];
  }
  export const plugins: { config: { get(name: string): { styles: { add(name: string, csl: string): void } } } };
}
declare module '@citation-js/plugin-csl';
