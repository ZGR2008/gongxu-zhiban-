import {hasInvalidText} from '../text-boundary.js';

/** Accept a single whole JSON document, optionally enclosed in one Markdown fence. */
export function parseModelJson(raw:string):unknown {
  const text=raw.trim();
  const fence=/^\x60\x60\x60(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60\x60\x60$/i.exec(text);
  const value:unknown=JSON.parse(fence?fence[1]:text);
  if(hasInvalidText(value))throw new SyntaxError('invalid_model_text');
  return value;
}

