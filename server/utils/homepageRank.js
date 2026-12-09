/**
 * Cross-platform homepage ranking for Everything multi-backend listings.
 *
 * Replaces naive round-robin intersperse with a mode-aware scorer that:
 * 1. Extracts comparable signals from Reddit-shaped t3 (and t1) children
 * 2. Z-normalizes engagement within each source host (fairness across Lemmy/Mbin/Nostr/Tildes/…)
 * 3. Applies sort-specific gravity / velocity / quality formulas
 * 4. Soft diversity penalty so one backend cannot dominate the first page
 *
 * Opt out: ?rank=off or HOMEPAGE_RANK=off
 */

const SOURCE_KEY = Symbol.for('everything.sourceHost')

/**
 * @param {unknown} value
 * @returns {number}
 */
function num(value) {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
}

/**
 * Infer source host from Everything-prefixed names (host:entity) or permalink.
 * @param {object} data
 * @returns {string}
 */
export function inferSourceHost(data = {}) {
    const candidates = [
        data.subreddit,
        data.author,
        data.subreddit_name_prefixed,
        data.permalink,
    ]
    for (const raw of candidates) {
        if (typeof raw !== 'string' || !raw) continue
        const cleaned = raw.replace(/^\/?r\//, '').replace(/^\/?u\//, '')
        const colon = cleaned.indexOf(':')
        if (colon > 0 && cleaned.includes('.', 0) && colon > cleaned.indexOf('.')) {
            return cleaned.slice(0, colon).toLowerCase()
        }
        // host:entity without requiring a dot (e.g. lemmy:technology shorthand)
        if (colon > 0 && !cleaned.slice(0, colon).includes('/')) {
            return cleaned.slice(0, colon).toLowerCase()
        }
    }
    return 'unknown'
}

/**
 * @param {object} child Reddit-shaped listing child { kind, data }
 * @param {number} nowSec
 */
export function extractFeatures(child, nowSec = Math.floor(Date.now() / 1000)) {
    const data = child?.data || {}
    const created = num(data.created_utc) || nowSec
    const ageHours = Math.max((nowSec - created) / 3600, 1 / 60)
    const score = num(data.score)
    const ups = num(data.ups) || Math.max(score, 0)
    const comments = num(data.num_comments)
    const ratio = data.upvote_ratio != null ? num(data.upvote_ratio) : null
    const source = inferSourceHost(data)

    return {
        child,
        source,
        score,
        ups,
        comments,
        ratio,
        ageHours,
        created,
        // Raw engagement mass (log-damped)
        mass: Math.log1p(Math.max(score, 0) + comments * 0.35 + ups * 0.15),
    }
}

/**
 * Z-score within each source so a Lemmy 2k-score post and a Tildes 40-score
 * post can compete on relative standing inside their home ecosystems.
 * @param {ReturnType<typeof extractFeatures>[]} features
 */
export function normalizeWithinSource(features) {
    /** @type {Map<string, ReturnType<typeof extractFeatures>[]>} */
    const bySource = new Map()
    for (const f of features) {
        if (!bySource.has(f.source)) bySource.set(f.source, [])
        bySource.get(f.source).push(f)
    }

    for (const group of bySource.values()) {
        const masses = group.map((g) => g.mass)
        const mean = masses.reduce((a, b) => a + b, 0) / Math.max(masses.length, 1)
        const variance =
            masses.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(masses.length, 1)
        const std = Math.sqrt(variance) || 1
        for (const g of group) {
            g.relMass = (g.mass - mean) / std
            g.sourceSize = group.length
        }
    }
    return features
}

/**
 * @param {string} sort primary path segment (hot|new|top|rising|best|…)
 */
export function scoreFeature(feature, sort) {
    const mode = (sort || 'hot').toLowerCase()
    const rel = feature.relMass ?? 0
    const age = feature.ageHours
    const ratioBoost = feature.ratio != null ? 0.25 + 0.75 * feature.ratio : 0.7

    switch (mode) {
        case 'new':
            return feature.created
        case 'top':
            // Backends already windowed; re-rank by cross-source relative mass
            return rel * 10 + feature.mass
        case 'rising':
            // Velocity: relative engagement per age, prefer young posts
            return (rel + 1.5) / Math.pow(age + 0.5, 1.15) + feature.comments / (age + 1) / 20
        case 'best':
            // Quality: relative standing × ratio, gentle age decay
            return (rel + 2) * ratioBoost / Math.log2(age + 2)
        case 'hot':
        default: {
            // Reddit/HN-style gravity on cross-source relative mass
            const gravity = 1.6
            return (rel + 2.2) / Math.pow(age + 2, gravity)
        }
    }
}

/**
 * Greedy diversity: when picking next item, penalize same source as recent picks.
 * @param {Array<{feature: any, rank: number}>} scored
 * @param {number} window
 * @param {number} penalty
 */
export function diversifyOrder(scored, window = 4, penalty = 0.35) {
    const remaining = [...scored].sort((a, b) => b.rank - a.rank)
    const out = []
    while (remaining.length) {
        let bestIdx = 0
        let bestAdj = -Infinity
        for (let i = 0; i < remaining.length; i++) {
            const candidate = remaining[i]
            const recent = out.slice(-window)
            const same = recent.filter((r) => r.feature.source === candidate.feature.source).length
            const adj = candidate.rank * Math.pow(1 - penalty, same)
            if (adj > bestAdj) {
                bestAdj = adj
                bestIdx = i
            }
        }
        out.push(remaining.splice(bestIdx, 1)[0])
    }
    return out
}

/**
 * Rank Reddit-shaped listing children across backends.
 * @param {object[]} children
 * @param {{ sort?: string, nowSec?: number, diversify?: boolean }} options
 */
export function rankHomepageChildren(children, options = {}) {
    const sort = options.sort || 'hot'
    const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000)
    const diversify = options.diversify !== false

    const features = normalizeWithinSource(
        children.filter(Boolean).map((child) => extractFeatures(child, nowSec))
    )

    if (sort.toLowerCase() === 'new') {
        return features
            .sort((a, b) => b.created - a.created)
            .map((f) => f.child)
    }

    const scored = features.map((feature) => ({
        feature,
        rank: scoreFeature(feature, sort),
    }))

    const ordered = diversify ? diversifyOrder(scored) : scored.sort((a, b) => b.rank - a.rank)
    return ordered.map(({ feature }) => feature.child)
}

/**
 * Merge multi-backend listing children with homepage ranking.
 * Falls back to intersperse when rank is disabled.
 * @param {Array<{ response: any, pathSite: string }>} successfulResponses
 * @param {{ sort?: string, rankEnabled?: boolean }} options
 * @param {Generator} intersperseFn
 */
export function mergeListingChildren(successfulResponses, options, intersperseFn) {
    const rankEnabled = options.rankEnabled !== false
    if (!rankEnabled) {
        return [...intersperseFn(...successfulResponses.map(({ response }) => response.data.children))]
    }

    const children = []
    for (const { response, pathSite } of successfulResponses) {
        for (const child of response.data.children || []) {
            if (!child?.data) continue
            // Stamp source when prefixing failed upstream
            if (!inferSourceHost(child.data) || inferSourceHost(child.data) === 'unknown') {
                child.data = { ...child.data, subreddit: `${pathSite}:${child.data.subreddit || 'all'}` }
            }
            children.push(child)
        }
    }
    return rankHomepageChildren(children, { sort: options.sort })
}

export { SOURCE_KEY }
