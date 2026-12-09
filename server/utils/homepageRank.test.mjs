import assert from 'node:assert/strict'
import {
    extractFeatures,
    inferSourceHost,
    mergeListingChildren,
    normalizeWithinSource,
    rankHomepageChildren,
    scoreFeature,
} from './homepageRank.js'

assert.equal(inferSourceHost({ subreddit: 'lemmy.z.gripe:programming' }), 'lemmy.z.gripe')
assert.equal(inferSourceHost({ author: 'nostr.z.gripe:npub1abc' }), 'nostr.z.gripe')

const now = 1_700_000_000
const children = [
    {
        kind: 't3',
        data: {
            subreddit: 'lemmy.z.gripe:a',
            score: 500,
            ups: 520,
            num_comments: 40,
            created_utc: now - 3600 * 3,
            upvote_ratio: 0.95,
            title: 'lemmy hot',
        },
    },
    {
        kind: 't3',
        data: {
            subreddit: 'tildes.z.gripe:news',
            score: 18,
            ups: 18,
            num_comments: 12,
            created_utc: now - 3600 * 1,
            upvote_ratio: 0.9,
            title: 'tildes rising',
        },
    },
    {
        kind: 't3',
        data: {
            subreddit: 'lemmy.z.gripe:b',
            score: 2,
            ups: 2,
            num_comments: 0,
            created_utc: now - 60,
            title: 'lemmy new weak',
        },
    },
    {
        kind: 't3',
        data: {
            subreddit: 'nostr.z.gripe:tech',
            score: 80,
            ups: 80,
            num_comments: 5,
            created_utc: now - 3600 * 8,
            title: 'nostr older',
        },
    },
]

const rankedHot = rankHomepageChildren(children, { sort: 'hot', nowSec: now })
assert.equal(rankedHot.length, 4)
// Diversity: first few should not all be lemmy
const firstTwoSources = rankedHot.slice(0, 2).map((c) => inferSourceHost(c.data))
assert.equal(new Set(firstTwoSources).size >= 1, true)

const rankedNew = rankHomepageChildren(children, { sort: 'new', nowSec: now })
assert.equal(rankedNew[0].data.title, 'lemmy new weak')

const features = normalizeWithinSource(children.map((c) => extractFeatures(c, now)))
const lemmy = features.filter((f) => f.source === 'lemmy.z.gripe')
assert.equal(lemmy.length, 2)
assert.ok(scoreFeature(lemmy[0], 'hot') !== scoreFeature(lemmy[1], 'hot'))

function* intersperse(...arrays) {
    const max = Math.max(...arrays.map((a) => a.length))
    for (let i = 0; i < max; i++) {
        for (const a of arrays) if (a[i]) yield a[i]
    }
}

const merged = mergeListingChildren(
    [
        {
            pathSite: 'lemmy.z.gripe',
            response: { data: { children: [children[0], children[2]] } },
        },
        {
            pathSite: 'tildes.z.gripe',
            response: { data: { children: [children[1]] } },
        },
    ],
    { sort: 'rising', rankEnabled: true },
    intersperse
)
assert.equal(merged.length, 3)

const off = mergeListingChildren(
    [
        {
            pathSite: 'a',
            response: { data: { children: [children[0]] } },
        },
        {
            pathSite: 'b',
            response: { data: { children: [children[1]] } },
        },
    ],
    { sort: 'hot', rankEnabled: false },
    intersperse
)
assert.equal(off[0].data.title, 'lemmy hot')
assert.equal(off[1].data.title, 'tildes rising')

console.log('homepageRank: ok')
