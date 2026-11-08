import { readFileSync } from "node:fs";
import { parseSoulSignature, validateSignaturePayload } from "../src/index.js";

const signature = parseSoulSignature(readFileSync("souls/examples/text-classifier-soul.md", "utf8"));
console.log({ signature_id: signature.signature_id, inputs: signature.inputs.map((field) => `${field.name}: ${field.type}`), outputs: signature.outputs.map((field) => `${field.name}: ${field.type}`) });
console.log(validateSignaturePayload(signature, "input", { text: "A short note", labels: ["positive", "negative"] }));
