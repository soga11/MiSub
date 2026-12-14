/**
 * 内置 Sing-Box 配置生成器
 * 将节点 URL 列表转换为基础可用的 sing-box JSON 配置。
 */

import { urlsToClashProxies } from '../../utils/url-to-clash.js';
import { getUniqueName } from './name-utils.js';
import { buildSingboxDnsConfig, DNS_PROXY_GROUP } from './safe-dns.js';
import { SINGBOX_SNIFF_RULE } from './sniffing-config.js';
import { buildModernSingboxConfig } from './modern-singbox-config.js';

// Fork 的 modern 配置（Momo 兼容模板：手动/自动选择、油管去广告优先、
// ChatGPT 台湾优先、fakeip DNS、固定镜像 rule-set）为基线，再叠加上游
// v2.8.0 的行为：首条域名嗅探、localhost 直连、Safe-DNS 境外 DoH
// （dns-foreign-* 经 🌐 DNS 出口）与国内明文 UDP（dns-cn-*）、.cn 后缀
// 直连（geosite-cn 之后、geoip-cn 之前，仅一条），以及 relay 等级的
// 链式代理（detour=入口节点 的落地副本，隐藏落地节点分组）。modern
// 的 remote/local/fakeip DNS 与分组优先级保持不变；🌐 DNS 出口选择器
// 在此补齐实际 outbound（modern 配置引用了该 tag 却未定义，sing-box
// 会因悬空引用拒绝配置），同时作为 rule-set 的 download_detour。
function ruleSetTags(rule) {
    if (Array.isArray(rule?.rule_set)) return rule.rule_set;
    return rule?.rule_set ? [rule.rule_set] : [];
}

function applyUpstreamSingboxEnhancements(config, nodeOutbounds = [], options = {}) {
    const isRelay = String(options.ruleLevel || '').toUpperCase() === 'RELAY';
    const rules = Array.isArray(config.route?.rules) ? config.route.rules : [];
    let withoutSniff = rules.filter((rule) => rule?.action !== 'sniff');
    const localhostRule = { domain_suffix: ['localhost'], outbound: 'DIRECT' };
    const hasLocalhost = withoutSniff.some(
        (rule) => Array.isArray(rule?.domain_suffix) && rule.domain_suffix.includes('localhost')
    );
    const privateIndex = withoutSniff.findIndex((rule) => rule?.ip_is_private === true);
    if (!hasLocalhost) {
        withoutSniff.splice(
            privateIndex >= 0 ? privateIndex + 1 : withoutSniff.length,
            0,
            localhostRule
        );
    }

    // 上游所有内置等级均在 GEOIP 之前包含 DOMAIN-SUFFIX,cn 直连；
    // modern 基线只有 geosite-cn/ext-cn-domain，补一条 .cn 兜底。
    const hasCnSuffix = withoutSniff.some(
        (rule) => Array.isArray(rule?.domain_suffix) && rule.domain_suffix.includes('cn')
    );
    if (!hasCnSuffix) {
        const geoipIndex = withoutSniff.findIndex((rule) => ruleSetTags(rule).includes('geoip-cn'));
        withoutSniff.splice(geoipIndex >= 0 ? geoipIndex : withoutSniff.length, 0, {
            domain_suffix: ['cn'],
            outbound: 'DIRECT',
        });
    }

    // relay 等级按上游形式把 route rule_set 规范化为数组；
    // 非 relay 保持 fork modern 的字符串形式（sing-box 两者均接受）。
    if (isRelay) {
        withoutSniff = withoutSniff.map((rule) =>
            rule?.rule_set && !Array.isArray(rule.rule_set)
                ? { ...rule, rule_set: [rule.rule_set] }
                : rule
        );
    }
    config.route = {
        ...config.route,
        rules: [{ ...SINGBOX_SNIFF_RULE }, ...withoutSniff],
    };

    // Safe-DNS：上游服务器排在最前（国内 UDP 直连、境外 DoH 经
    // 🌐 DNS 出口，customDnsOverride/dnsMode 在此生效），modern 的
    // remote/local/fakeip 保留在后，dns.final 与 fakeip 首条规则不变。
    // A/AAAA 仍由 fakeip 首条规则承载；其余查询中 .cn/.lan/.local 走
    // 国内 UDP、HTTPS/SVCB 走境外 DoH，geosite-cn 仍走 local。
    const upstreamDns = buildSingboxDnsConfig(options.customDnsOverride || '', {
        mode: options.dnsMode,
        proxyGroup: DNS_PROXY_GROUP,
    });
    const upstreamTags = new Set(upstreamDns.servers.map((server) => server.tag));
    const domesticTag =
        upstreamDns.servers.find((server) => server.tag.startsWith('dns-cn'))?.tag || 'dns-cn-1';
    const foreignTag =
        upstreamDns.servers.find((server) => server.tag.startsWith('dns-foreign'))?.tag ||
        'dns-foreign-1';
    config.dns = {
        ...config.dns,
        servers: [
            ...upstreamDns.servers,
            ...(Array.isArray(config.dns?.servers) ? config.dns.servers : []).filter(
                (server) => !upstreamTags.has(server.tag)
            ),
        ],
        rules: [
            ...(Array.isArray(config.dns?.rules) ? config.dns.rules : []),
            { domain_suffix: ['.cn', '.lan', '.local'], server: domesticTag },
            { query_type: ['HTTPS', 'SVCB'], server: foreignTag },
        ],
    };

    let outbounds = Array.isArray(config.outbounds) ? config.outbounds : [];

    if (isRelay) {
        // 上游 relay：每个节点生成 detour=入口节点 的链式落地副本，
        // 🔗 链式代理仅选择这些副本，不输出落地节点分组；入口节点
        // 只含自动/手动/直连/原始节点，避免与总出口互相回引成环。
        const nodeTags = nodeOutbounds.map((outbound) => outbound.tag);
        const chainOutbounds = nodeOutbounds.map((outbound) => ({
            ...outbound,
            tag: `🔗 链式代理 - ${outbound.tag}`,
            detour: '入口节点',
        }));
        const chainTags = chainOutbounds.map((outbound) => outbound.tag);
        const existingTags = new Set(outbounds.map((outbound) => outbound?.tag));
        const entryMembers = ['♻️ 自动选择', '👋 手动选择', 'DIRECT', ...nodeTags].filter(
            (tag, index, list) =>
                list.indexOf(tag) === index && (existingTags.has(tag) || nodeTags.includes(tag))
        );
        outbounds = outbounds
            .filter((outbound) => outbound?.tag !== '落地节点')
            .map((outbound) => {
                if (outbound?.tag === '🐟 漏网之鱼' && Array.isArray(outbound.outbounds)) {
                    // 未匹配流量默认走链式代理（上游 relay 的 MATCH 语义），
                    // 其余 modern 分组与规则顺序保持不变。
                    return {
                        ...outbound,
                        outbounds: [
                            '🔗 链式代理',
                            ...outbound.outbounds.filter((tag) => tag !== '🔗 链式代理'),
                        ],
                    };
                }
                if (outbound?.tag === '🚀 节点选择' && Array.isArray(outbound.outbounds)) {
                    return {
                        ...outbound,
                        outbounds: outbound.outbounds.includes('🔗 链式代理')
                            ? outbound.outbounds
                            : [...outbound.outbounds, '🔗 链式代理'],
                    };
                }
                return outbound;
            });
        outbounds = [
            ...outbounds,
            ...chainOutbounds,
            {
                tag: '入口节点',
                type: 'selector',
                outbounds: entryMembers.length > 0 ? entryMembers : ['DIRECT'],
            },
            {
                tag: '🔗 链式代理',
                type: 'selector',
                outbounds: chainTags.length > 0 ? chainTags : ['DIRECT'],
            },
        ];
    }

    if (!outbounds.some((outbound) => outbound?.tag === DNS_PROXY_GROUP)) {
        const existingTags = new Set(outbounds.map((outbound) => outbound?.tag));
        const members = ['🚀 节点选择', '👋 手动选择', '♻️ 自动选择', 'DIRECT'].filter((tag) =>
            existingTags.has(tag)
        );
        outbounds = [
            ...outbounds,
            {
                tag: DNS_PROXY_GROUP,
                type: 'selector',
                outbounds: members.length > 0 ? members : ['DIRECT'],
                default: members[0] || 'DIRECT',
            },
        ];
    }
    config.outbounds = outbounds;
    return config;
}

function cleanControlChars(str) {
    if (typeof str !== 'string') return str;
    // eslint-disable-next-line no-control-regex
    return str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

function sanitizeName(name) {
    if (!name) return 'Untitled';
    let safe = cleanControlChars(name);
    safe = safe
        .replace(/\s+/g, ' ')
        .replace(/[\r\n\t]/g, ' ')
        .trim();
    return safe || 'Untitled';
}

function parsePort(port) {
    const num = Number.parseInt(String(port), 10);
    return Number.isFinite(num) ? num : undefined;
}

function buildOutbound(proxy) {
    if (!proxy || !proxy.server || !proxy.port) return null;

    const type = (proxy.type || '').toLowerCase();
    const tag = sanitizeName(proxy.name);
    const server = proxy.server;
    const port = parsePort(proxy.port);
    if (!port) return null;

    const outbound = { tag, type: 'direct' };

    if (type === 'ss' || type === 'shadowsocks') {
        outbound.type = 'shadowsocks';
        outbound.server = server;
        outbound.server_port = port;
        outbound.method = proxy.cipher || 'aes-128-gcm';
        outbound.password = proxy.password || '';
        if (proxy.udp) outbound.udp_over_tcp = false;

        // sing-box 的 Shadowsocks 出站使用 SIP003 plugin/plugin_opts；
        // `transport` 仅属于 V2Ray 传输协议，SFA 会严格拒绝它。
        const plugin = proxy.plugin || '';
        const opts = proxy['plugin-opts'] || proxy.pluginOpts || {};
        if (plugin === 'v2ray-plugin' || opts.mode === 'websocket') {
            outbound.plugin = 'v2ray-plugin';
            const pluginOptions = ['mode=websocket'];
            if (opts.host) pluginOptions.push(`host=${opts.host}`);
            if (opts.path) pluginOptions.push(`path=${opts.path}`);
            if (opts.tls || opts.mode === 'websocket-tls') pluginOptions.push('tls');
            outbound.plugin_opts = pluginOptions.join(';');
        }
    } else if (type === 'vmess') {
        outbound.type = 'vmess';
        outbound.server = server;
        outbound.server_port = port;
        outbound.uuid = proxy.uuid || '';
        outbound.security = proxy.cipher || 'auto';
        outbound.alter_id = Number.isFinite(Number(proxy.alterId)) ? Number(proxy.alterId) : 0;
        if (proxy.tls || proxy.sni || proxy.servername || proxy['skip-cert-verify']) {
            outbound.tls = {
                enabled: true,
                server_name: proxy.sni || proxy.servername || server,
            };
            if (proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true) {
                outbound.tls.insecure = true;
            }
        }
        outbound.transport = {
            type: proxy.network === 'ws' ? 'ws' : 'tcp',
        };
        if (proxy['ws-opts']?.path || proxy.wsOpts?.path) {
            outbound.transport.path = proxy['ws-opts']?.path || proxy.wsOpts?.path;
        }
        const host = proxy['ws-opts']?.headers?.Host || proxy.wsOpts?.headers?.Host;
        if (host) outbound.transport.headers = { Host: host };
    } else if (type === 'vless') {
        outbound.type = 'vless';
        outbound.server = server;
        outbound.server_port = port;
        outbound.uuid = proxy.uuid || '';
        if (proxy.network) {
            outbound.transport = { type: proxy.network };
            if (proxy.network === 'ws') {
                const wsOpts = proxy['ws-opts'] || proxy.wsOpts;
                if (wsOpts?.path) outbound.transport.path = wsOpts.path;
                if (wsOpts?.headers?.Host)
                    outbound.transport.headers = { Host: wsOpts.headers.Host };
            } else if (proxy.network === 'grpc') {
                const grpcOpts = proxy['grpc-opts'] || proxy.grpcOpts;
                if (grpcOpts?.['grpc-service-name'])
                    outbound.transport.service_name = grpcOpts['grpc-service-name'];
            } else if (proxy.network === 'xhttp') {
                const xhttpOpts = proxy['xhttp-opts'] || proxy.xhttpOpts;
                if (xhttpOpts?.path) outbound.transport.path = xhttpOpts.path;
                if (xhttpOpts?.host) outbound.transport.host = xhttpOpts.host;
                if (xhttpOpts?.mode) outbound.transport.mode = xhttpOpts.mode;
            }
        }
        if (proxy.flow) outbound.flow = proxy.flow;
        if (proxy.reality_opts || proxy['reality-opts']) {
            const reality = proxy.reality_opts || proxy['reality-opts'];
            outbound.tls = {
                enabled: true,
                server_name: proxy.sni || proxy.servername || server,
                utls: { enabled: true, fingerprint: proxy['client-fingerprint'] || 'chrome' },
                reality: {
                    enabled: true,
                    public_key: reality['public-key'] || reality.public_key,
                    short_id: reality['short-id'] || reality.short_id,
                },
            };
        }
    } else if (type === 'trojan') {
        outbound.type = 'trojan';
        outbound.server = server;
        outbound.server_port = port;
        outbound.password = proxy.password || '';
        outbound.tls = {
            enabled: true,
            server_name: proxy.sni || proxy.servername || server,
        };
        if (proxy.network === 'ws') {
            const wsOpts = proxy['ws-opts'] || proxy.wsOpts;
            outbound.transport = {
                type: 'ws',
                path: wsOpts?.path || '/',
                headers: wsOpts?.headers || {},
            };
        }
    } else if (type === 'hysteria2' || type === 'hy2') {
        outbound.type = 'hysteria2';
        outbound.server = server;
        outbound.server_port = port;
        outbound.password = proxy.password || '';
        outbound.tls = {
            enabled: true,
            server_name: proxy.sni || proxy.servername || server,
        };
    } else if (type === 'tuic') {
        outbound.type = 'tuic';
        outbound.server = server;
        outbound.server_port = port;
        outbound.uuid = proxy.uuid || '';
        outbound.password = proxy.password || '';

        const congestionControl =
            proxy['congestion-controller'] || proxy['congestion-control'] || proxy.congestion;
        if (congestionControl) outbound.congestion_control = congestionControl;
        // sing-box TUIC 支持 udp_relay_mode（仅 native / quic 两个合法值），
        // 其他取值一律丢弃，避免解码失败（与 render-singbox 保持一致）
        const udpRelayMode = proxy['udp-relay-mode'] || proxy.udpRelayMode;
        if (udpRelayMode === 'native' || udpRelayMode === 'quic') {
            outbound.udp_relay_mode = udpRelayMode;
        }
        if (proxy['udp-over-stream'] !== undefined)
            outbound.udp_over_stream = Boolean(proxy['udp-over-stream']);
        if (proxy['zero-rtt-handshake'] !== undefined || proxy['reduce-rtt'] !== undefined) {
            outbound.zero_rtt_handshake = Boolean(
                proxy['zero-rtt-handshake'] ?? proxy['reduce-rtt']
            );
        }
        if (proxy.heartbeat) outbound.heartbeat = String(proxy.heartbeat);
        if (proxy.network) outbound.network = proxy.network;

        outbound.tls = {
            enabled: true,
            server_name: proxy.sni || proxy.servername || server,
        };
        if (proxy.alpn) outbound.tls.alpn = Array.isArray(proxy.alpn) ? proxy.alpn : [proxy.alpn];
    } else if (type === 'anytls') {
        outbound.type = 'anytls';
        outbound.server = server;
        outbound.server_port = port;
        outbound.password = proxy.password || '';
        outbound.tls = {
            enabled: true,
            server_name: proxy.sni || proxy.servername || server,
        };
    } else if (type === 'snell') {
        outbound.type = 'snell';
        outbound.server = server;
        outbound.server_port = port;
        outbound.psk = proxy.psk || proxy.password || '';
        if (proxy.version) outbound.version = Number(proxy.version);
    } else if (type === 'wireguard') {
        outbound.type = 'wireguard';
        outbound.server = server;
        outbound.server_port = port;
        outbound.private_key = proxy['private-key'] || '';
        outbound.local_address = Array.isArray(proxy.ip) ? proxy.ip : proxy.ip ? [proxy.ip] : [];
        outbound.peer_public_key = proxy['public-key'] || '';
        outbound.pre_shared_key = proxy['preshared-key'] || '';
        outbound.reserved = proxy.reserved;
    } else if (type === 'http' || type === 'https') {
        outbound.type = 'http';
        outbound.server = server;
        outbound.server_port = port;
        if (proxy.username) outbound.username = proxy.username;
        if (proxy.password) outbound.password = proxy.password;
        if (type === 'https' || proxy.tls || proxy.sni || proxy.servername) {
            outbound.tls = {
                enabled: true,
                server_name: proxy.sni || proxy.servername || server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            };
        }
    } else if (type === 'socks5' || type === 'socks5-tls') {
        outbound.type = 'socks';
        outbound.server = server;
        outbound.server_port = port;
        if (proxy.username) outbound.username = proxy.username;
        if (proxy.password) outbound.password = proxy.password;
        if (type === 'socks5-tls') {
            outbound.tls = {
                enabled: true,
                server_name: proxy.sni || proxy.servername || server,
            };
        }
    } else {
        return null;
    }

    if (proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true) {
        outbound.tls = outbound.tls || {};
        outbound.tls.enabled = true;
        outbound.tls.insecure = true;
    }
    if (
        (proxy.sni || proxy.servername) &&
        ((type !== 'ss' && type !== 'shadowsocks') || proxy.tls || outbound.tls?.enabled)
    ) {
        outbound.tls = outbound.tls || {};
        outbound.tls.server_name = proxy.sni || proxy.servername;
    }
    if (proxy['client-fingerprint']) {
        outbound.tls = outbound.tls || {};
        outbound.tls.utls = { enabled: true, fingerprint: proxy['client-fingerprint'] };
    }

    if (proxy.tfo) {
        outbound.tcp_fast_open = true;
    }

    return outbound;
}

export function generateBuiltinSingboxConfig(nodeList, options = {}) {
    // options（ruleLevel/dnsMode/customDnsOverride 等）仍透传给
    // urlsToClashProxies 处理节点级开关；配置骨架走 fork modern 基线。

    const cleanedNodeList = cleanControlChars(nodeList);
    const nodeUrls = cleanedNodeList
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'));

    const outbounds = [];
    const usedNames = new Map();

    const proxies = urlsToClashProxies(nodeUrls, options);

    // 应用 UDP 开关
    // (已在 urlsToClashProxies 中全局处理)

    for (const clashProxy of proxies) {
        const baseName = sanitizeName(clashProxy.name);
        clashProxy.name = getUniqueName(baseName, usedNames);

        const outbound = buildOutbound(clashProxy);
        if (outbound) {
            outbounds.push(outbound);
        }
    }

    // 无可用节点时不预置 DIRECT：modern 配置自带 DIRECT/REJECT 并以
    // DIRECT 兜底手动/自动分组，预置会产生重复 tag 的 outbound。

    // Fork modern 配置为基线；上游嗅探/localhost/.cn 直连、Safe-DNS
    // （customDnsOverride/dnsMode）与 relay 链式代理（ruleLevel）由
    // applyUpstreamSingboxEnhancements 叠加，见文件头说明。
    const config = applyUpstreamSingboxEnhancements(
        buildModernSingboxConfig(outbounds),
        outbounds,
        options
    );

    return JSON.stringify(config, null, 2) + '\n';
}
