export function createUnifiedTemplateModel(input = {}) {
    return {
        meta: {
            name: input.meta?.name || 'MiSub',
            source: input.meta?.source || 'builtin',
            target: input.meta?.target || 'clash',
            ruleLevel: input.meta?.ruleLevel || 'std',
            // 客户端内核能力标记：仅 Mihomo/Meta 支持节点级 dialer-proxy（链式代理）。
            isMeta: Boolean(input.meta?.isMeta),
        },
        proxies: Array.isArray(input.proxies) ? input.proxies : [],
        groups: Array.isArray(input.groups) ? input.groups : [],
        rules: Array.isArray(input.rules) ? input.rules : [],
        settings: {
            managedConfigUrl: input.settings?.managedConfigUrl || '',
            interval: input.settings?.interval || 86400,
            skipCertVerify: Boolean(input.settings?.skipCertVerify),
            enableUdp: Boolean(input.settings?.enableUdp),
            customDnsOverride: input.settings?.customDnsOverride || '',
            dnsMode: input.settings?.dnsMode || 'clean',
        },
        extras: typeof input.extras === 'object' && input.extras !== null ? input.extras : {},
    };
}

export function normalizeUnifiedTemplateModel(model = {}) {
    return createUnifiedTemplateModel(model);
}

/**
 * 格式化规则的附加参数（如 no-resolve），返回 ",no-resolve" 形式的后缀。
 * 模板里 GEOIP/IP-CIDR 等规则写的 no-resolve 存在 rule.extras 中，
 * 渲染时必须带上，否则客户端会对域名连接触发 DNS 解析。
 * 只保留合法的参数形态，避免把任意文本注入生成的配置。
 */
export function formatRuleExtras(rule) {
    if (!Array.isArray(rule?.extras)) return '';
    const extras = rule.extras
        .map((extra) => String(extra || '').trim())
        .filter((extra) => /^[a-zA-Z][a-zA-Z0-9_-]*(=[^,\s]+)?$/.test(extra));
    return extras.length > 0 ? `,${extras.join(',')}` : '';
}
