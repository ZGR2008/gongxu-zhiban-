export const codeLanguages={
  typescript:{name:'TypeScript',extension:'ts'},javascript:{name:'JavaScript',extension:'js'},
  python:{name:'Python',extension:'py'},java:{name:'Java',extension:'java'},c:{name:'C',extension:'c'},
  cpp:{name:'C++',extension:'cpp'},sql:{name:'SQL',extension:'sql'},
};
export type CodeLanguage=keyof typeof codeLanguages;
export const languageName=(language:string)=>codeLanguages[language as CodeLanguage]?.name??language;
export const hasLocalParser=(language:string)=>language==='javascript'||language==='typescript';

