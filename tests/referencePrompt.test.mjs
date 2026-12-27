import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildReferenceLabelsLine,
    transformReferencePrompt,
    withReferenceBinding,
} from '../packages/studio/src/referencePrompt.js';
test('@imageN tokens are normalized to natural-language mentions', () => {
    assert.equal(transformReferencePrompt('put the hat from @image1 on the cat in @image2'), 'put the hat from image 1 on the cat in image 2');
    assert.equal(transformReferencePrompt('Combine @image_1 and @IMAGE2'), 'Combine image 1 and image 2');
    assert.equal(transformReferencePrompt('mail to a@image.co'), 'mail to a@image.co', 'bare domains stay untouched');
    assert.equal(transformReferencePrompt('@image21'), '@image21', 'out-of-range tokens are kept');
    assert.equal(transformReferencePrompt('no refs here'), 'no refs here');
    assert.equal(transformReferencePrompt(undefined), '');
});

test('labels line only lists labeled references, by upload order', () => {
    assert.equal(buildReferenceLabelsLine(['chat', '', 'fond parisien']), 'Reference images: image 1 = "chat"; image 3 = "fond parisien".');
    assert.equal(buildReferenceLabelsLine([]), '');
    assert.equal(buildReferenceLabelsLine(['', '   ']), '');
    assert.equal(buildReferenceLabelsLine(null), '');
});

test('withReferenceBinding appends the binding line after the normalized prompt', () => {
    assert.equal(
        withReferenceBinding('mets le chapeau de @image2 sur @image1', ['chat', 'chapeau']),
        'mets le chapeau de image 2 sur image 1\n\nReference images: image 1 = "chat"; image 2 = "chapeau".',
    );
    assert.equal(withReferenceBinding('juste le prompt', []), 'juste le prompt');
    assert.equal(withReferenceBinding('', ['chat']), 'Reference images: image 1 = "chat".');
});
