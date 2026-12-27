// Reference citation for multi-image prompts. Image-edit models bind their
// references by upload order and understand natural-language mentions ("image
// 1", "the second image"), not the @imageN tag syntax used by video models.
// This module lets a user write @image1 in the prompt and converts it to the
// wording every instruction-following edit model understands, plus an explicit
// binding line when the user gave the references custom labels.

const REF_TOKEN_RE = /@image\s*_?\s*(\d{1,2})\b/gi;

export function transformReferencePrompt(prompt) {
    if (typeof prompt !== 'string') return '';
    return prompt.replace(REF_TOKEN_RE, (_match, digits) => {
        const n = Number(digits);
        return n >= 1 && n <= 20 ? `image ${n}` : _match;
    });
}

export function buildReferenceLabelsLine(labels) {
    if (!Array.isArray(labels)) return '';
    const named = labels
        .map((label, index) => ({ label, number: index + 1 }))
        .filter((item) => typeof item.label === 'string' && item.label.trim().length > 0)
        .map((item) => `image ${item.number} = "${item.label.trim()}"`);
    if (named.length === 0) return '';
    return `Reference images: ${named.join('; ')}.`;
}

// Returns the final prompt sent to the model: user prompt with @imageN tokens
// normalized, plus the labels binding line (only when labels exist).
export function withReferenceBinding(prompt, labels) {
    const base = transformReferencePrompt(prompt);
    const line = buildReferenceLabelsLine(labels);
    if (!line) return base;
    return base ? `${base}\n\n${line}` : line;
}
