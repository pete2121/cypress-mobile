"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const MAX_XML = 8 * 1024 * 1024, MAX_NODES = 10000;
function decodeXml(value) {
    return value.replace(/&([^;\s<>&]+);/g, (_match, entity) => {
        const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
        if (Object.hasOwn(named, entity))
            return named[entity];
        if (/^#(?:x[0-9a-f]+|[0-9]+)$/i.test(entity)) {
            const n = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
            if (Number.isInteger(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff))
                return String.fromCodePoint(n);
        }
        throw new Error('Unsupported XML entity');
    });
}
function parseBounds(s) {
    const match = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(s);
    if (!match)
        return null;
    const [x1, y1, x2, y2] = match.slice(1).map(Number);
    if (![x1, y1, x2, y2].every(Number.isSafeInteger) || x2 <= x1 || y2 <= y1)
        return null;
    return { x1, y1, x2, y2 };
}
function xpathLiteral(s) {
    if (!s.includes("'"))
        return "'" + s + "'";
    if (!s.includes('"'))
        return '"' + s + '"';
    return 'concat(' + s.split("'").map(x => "'" + x + "'").join(', "\'", ') + ')';
}
// Appium's UiAutomator2 id strategy auto-prefixes unqualified IDs with the
// app package. A hierarchy may instead expose a literal, nonstandard ID (e.g.
// a Compose testTag). Only use id= for canonical package-qualified IDs; for
// all other IDs, target the exact resource-id attribute without auto-prefixing.
function isQualifiedResourceId(id) {
    return /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*:id\/[A-Za-z0-9_]+$/.test(id);
}
function parseHierarchy(xml) {
    if (typeof xml !== 'string' || xml.length > MAX_XML || /<!DOCTYPE|<!ENTITY/i.test(xml))
        throw new Error('Unsupported or oversized Android hierarchy');
    const nodes = [];
    const stack = [];
    const tokens = /<(?:[^<>"']|"[^"]*"|'[^']*')*>/g;
    let m, offset = 0, rootSeen = false;
    while ((m = tokens.exec(xml))) {
        if (xml.slice(offset, m.index).trim())
            throw new Error('Unexpected XML content in Android hierarchy');
        offset = tokens.lastIndex;
        const token = m[0];
        if (/^<\?xml\s/i.test(token) && !rootSeen)
            continue;
        const closing = /^<\/([\w.:-]+)\s*>$/.exec(token);
        if (closing) {
            if (stack.pop()?.tag !== closing[1])
                throw new Error('Mismatched XML tag in Android hierarchy');
            continue;
        }
        const opening = /^<([\w.:-]+)([\s\S]*?)(\/?)>$/.exec(token);
        if (!opening)
            throw new Error('Unsupported XML tag in Android hierarchy');
        const [, tag, rest, selfClosing] = opening;
        if (!rootSeen) {
            if (tag !== 'hierarchy')
                throw new Error('Expected native Android hierarchy (switch Appium to NATIVE_APP first)');
            rootSeen = true;
        }
        else if (!stack.length)
            throw new Error('Multiple Android hierarchy roots');
        if (stack.length > 128 || nodes.length >= MAX_NODES)
            throw new Error('Android hierarchy exceeds inspector limits');
        const attrs = Object.create(null);
        const attr = /\s+([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gy;
        let pos = 0, a;
        while ((a = attr.exec(rest))) {
            if (Object.hasOwn(attrs, a[1]))
                throw new Error('Duplicate XML attribute');
            attrs[a[1]] = decodeXml(a[2] ?? a[3] ?? '');
            pos = attr.lastIndex;
        }
        if (rest.slice(pos).trim())
            throw new Error('Invalid XML attributes in Android hierarchy');
        let id = null;
        if (tag !== 'hierarchy') {
            const className = attrs.class || (tag === 'node' ? '' : tag);
            if (className) {
                id = nodes.length;
                const password = attrs.password === 'true';
                nodes.push({
                    id, parentId: stack.at(-1)?.id ?? null, depth: Math.max(0, stack.length - 1),
                    className, resourceId: attrs['resource-id'] || '', accessibilityId: attrs['content-desc'] || '',
                    text: password ? '' : attrs.text || '', packageName: attrs.package || '', bounds: parseBounds(attrs.bounds || ''),
                    clickable: attrs.clickable === 'true', enabled: attrs.enabled !== 'false',
                    editable: attrs.editable === 'true' || className.endsWith('EditText'), password,
                    visible: attrs.displayed !== 'false' && attrs['visible-to-user'] !== 'false', candidates: []
                });
            }
        }
        if (!selfClosing)
            stack.push({ tag, id });
    }
    if (!rootSeen || stack.length || xml.slice(offset).trim())
        throw new Error('Incomplete Android hierarchy');
    if (!nodes.length)
        throw new Error('No inspectable native Android elements found');
    addCandidates(nodes);
    return nodes;
}
function addCandidates(nodes) {
    // Count across the whole snapshot, including hidden nodes, so duplicate
    // accessibility IDs and resource IDs are not presented as unique.
    const key = (...v) => JSON.stringify(v);
    const counts = new Map(), indexes = new Map();
    const tuples = (n) => [
        ['desc', n.accessibilityId], ['id', n.resourceId], ['text', n.text], ['class', n.className],
        ['idText', n.resourceId, n.text], ['idDesc', n.resourceId, n.accessibilityId],
        ['descClass', n.accessibilityId, n.className], ['idClass', n.resourceId, n.className],
        ['textClass', n.text, n.className]
    ];
    for (const node of nodes)
        for (const tuple of tuples(node)) {
            const k = key(...tuple);
            counts.set(k, (counts.get(k) || 0) + 1);
        }
    const unique = (...v) => v.slice(1).every(value => !!value.trim()) && counts.get(key(...v)) === 1;
    for (const n of nodes) {
        const c = [], push = (selector, strategy, note) => c.push({ selector, strategy, note });
        const { accessibilityId: desc, resourceId: id, text, className: cls } = n;
        if (unique('desc', desc))
            push('~' + desc, 'Accessibility ID', 'Unique in this snapshot; preferred for automation.');
        if (unique('id', id)) {
            if (isQualifiedResourceId(id))
                push('id=' + id, 'Resource ID', 'Unique in this snapshot; full Android resource ID.');
            else
                push('xpath=//*[@resource-id=' + xpathLiteral(id) + ']', 'Resource ID XPath', 'Unique in this snapshot; matches the literal resource ID without Appium package auto-prefixing.');
        }
        if (unique('text', text))
            push('xpath=//*[@text=' + xpathLiteral(text) + ']', 'Text XPath', 'Unique now; text can change or be localized.');
        const combos = [
            ['idDesc', 'resource-id', id, 'content-desc', desc],
            ['idText', 'resource-id', id, 'text', text],
            ['idClass', 'resource-id', id, 'class', cls],
            ['descClass', 'content-desc', desc, 'class', cls],
            ['textClass', 'text', text, 'class', cls]
        ];
        for (const [kind, attr1, v1, attr2, v2] of combos) {
            if (unique(kind, v1, v2))
                push('xpath=//*[@' + attr1 + '=' + xpathLiteral(v1) + ' and @' + attr2 + '=' + xpathLiteral(v2) + ']', 'Combined XPath', 'Unique in this snapshot; depends on both attributes.');
        }
        if (unique('class', cls))
            push('class=' + cls, 'Class name', 'Unique in this snapshot only.');
        const index = (indexes.get(cls) || 0) + 1;
        indexes.set(cls, index);
        if (!c.length)
            push('xpath=(//*[@class=' + xpathLiteral(cls) + '])[' + index + ']', 'Positional XPath', 'Fallback only; order may change. Prefer adding a unique accessibility ID.');
        n.candidates = c;
    }
}
function pickNode(nodes, x, y) {
    const area = (n) => (n.bounds.x2 - n.bounds.x1) * (n.bounds.y2 - n.bounds.y1);
    return nodes.filter(n => n.visible && n.bounds && x >= n.bounds.x1 && x < n.bounds.x2 && y >= n.bounds.y1 && y < n.bounds.y2)
        .sort((a, b) => area(a) - area(b) || b.depth - a.depth || Number(b.clickable) - Number(a.clickable) || b.id - a.id)[0];
}
function cypressSnippet(selector, action = 'get') {
    const call = 'cy.mobile.get(' + JSON.stringify(selector) + ')';
    if (action === 'tap')
        return call + '.tap();';
    if (action === 'visible')
        return call + ".should('be.visible');";
    if (action === 'type')
        return call + ".type('your text');";
    if (action === 'text')
        return call + ".text().should('eq', 'expected text');";
    return call + ';';
}
module.exports = { parseHierarchy, parseBounds, xpathLiteral, pickNode, cypressSnippet };
