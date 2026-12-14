import { urlsToClashProxies } from '../../../utils/url-to-clash.js';
import { normalizeUnifiedTemplateModel } from '../template-model.js';
import { buildSingboxDnsConfig, DNS_PROXY_GROUP, SINGBOX_CN_RULE_SET } from '../safe-dns.js';
import { getSingboxDnsRuleSet, pinRemoteRuleUrl } from '../builtin-rules-provider.js';
import { SINGBOX_SNIFF_RULE } from '../sniffing-config.js';
import { buildModernSingboxConfig } from '../modern-singbox-config.js';

// 与 builtin-singbox-generator.js 的同名函数保持一致：fork modern 配置
// （Momo 兼容、手动/自动选择、油管去广告优先、ChatGPT 台湾优先、fakeip
// DNS、固定镜像 rule-set）为基线，叠加上游 v2.8.0 的首条域名嗅探、
// localhost 直连，并为 rule-set 的 download_detour 补齐实际存在的
// 🌐 DNS 出口选择器（modern 配置引用了该 tag 却未定义对应 outbound）。
// 注意：自定义 sing-box JSON 模板不走这里，见 template-pipeline.js 的
// renderSingboxFromJsonTemplate（raw URL 骨架 + filter 字段、组名无关）。
function applyUpstreamSingboxEnhancements(config) {
    const rules = Array.isArray(config.route?.rules) ? config.route.rules : [];
    const withoutSniff = rules.filter((rule) => rule?.action !== 'sniff');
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
    config.route = {
        ...config.route,
        rules: [{ ...SINGBOX_SNIFF_RULE }, ...withoutSniff],
    };

    const outbounds = Array.isArray(config.outbounds) ? config.outbounds : [];
    if (!outbounds.some((outbound) => outbound?.tag === DNS_PROXY_GROUP)) {
        const existingTags = new Set(outbounds.map((outbound) => outbound?.tag));
        const members = ['🚀 节点选择', '👋 手动选择', '♻️ 自动选择', 'DIRECT'].filter((tag) =>
            existingTags.has(tag)
        );
        config.outbounds = [
            ...outbounds,
            {
                tag: DNS_PROXY_GROUP,
                type: 'selector',
                outbounds: members.length > 0 ? members : ['DIRECT'],
                default: members[0] || 'DIRECT',
            },
        ];
    }
    return config;
}

function sanitizeTag(value) {
    return String(value || '').trim() || 'Untitled';
}

function parsePort(port) {
    const num = Number.parseInt(String(port), 10);
    return Number.isFinite(num) ? num : undefined;
}

export function buildOutbound(proxy) {
    if (!proxy || !proxy.server || !proxy.port) return null;

    const type = String(proxy.type || '').toLowerCase();
    const tag = sanitizeTag(proxy.name);
    const server = proxy.server;
    const serverPort = parsePort(proxy.port);
    if (!serverPort) return null;

    if (type === 'http' || type === 'https') {
        const outbound = {
            tag,
            type: 'http',
            server,
            server_port: serverPort,
            username: proxy.username || undefined,
            password: proxy.password || undefined,
        };
        if (type === 'https' || proxy.tls || proxy.sni || proxy.servername) {
            outbound.tls = {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            };
        }
        return outbound;
    }

    if (type === 'trojan') {
        return {
            tag,
            type: 'trojan',
            server,
            server_port: serverPort,
            password: proxy.password || '',
            tls: {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            },
        };
    }

    if (type === 'socks' || type === 'socks5' || type === 'socks5-tls') {
        const outbound = {
            tag,
            type: 'socks',
            server,
            server_port: serverPort,
            version: '5',
        };
        if (proxy.username) outbound.username = proxy.username;
        if (proxy.password) outbound.password = proxy.password;
        if (type === 'socks5-tls') {
            outbound.tls = {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            };
        }
        return outbound;
    }

    if (type === 'anytls') {
        return {
            tag,
            type: 'anytls',
            server,
            server_port: serverPort,
            password: proxy.password || '',
            tls: {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            },
        };
    }

    if (type === 'ss' || type === 'shadowsocks') {
        const outbound = {
            tag,
            type: 'shadowsocks',
            server,
            server_port: serverPort,
            method: proxy.cipher || 'aes-128-gcm',
            password: proxy.password || '',
        };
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
        return outbound;
    }

    if (type === 'vmess') {
        const outbound = {
            tag,
            type: 'vmess',
            server,
            server_port: serverPort,
            uuid: proxy.uuid || '',
            security: proxy.cipher || 'auto',
            // sing-box VMess schema 无 udp_relay_mode / congestion_control，输出会导致解码失败
            alter_id: Number.isFinite(Number(proxy.alterId)) ? Number(proxy.alterId) : 0,
        };

        const network = proxy.network || '';
        if (network === 'ws') {
            const wsOpts = proxy['ws-opts'] || proxy.wsOpts;
            outbound.transport = {
                type: 'ws',
                path: wsOpts?.path || '/',
                headers: wsOpts?.headers || {},
            };
        } else if (network === 'grpc') {
            const grpcOpts = proxy['grpc-opts'] || proxy.grpcOpts;
            outbound.transport = {
                type: 'grpc',
                service_name: grpcOpts?.['grpc-service-name'] || grpcOpts?.serviceName || 'grpc',
            };
        } else if (network === 'h2' || network === 'http') {
            const opts = proxy[`${network}-opts`] || proxy[`${network}Opts`];
            outbound.transport = {
                type: network === 'h2' ? 'h2' : 'http',
                host: opts?.host ? (Array.isArray(opts.host) ? opts.host : [opts.host]) : [],
                path: opts?.path || '/',
            };
        }

        if (proxy.tls || proxy.sni || proxy.servername) {
            outbound.tls = {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            };
            if (proxy.alpn)
                outbound.tls.alpn = Array.isArray(proxy.alpn) ? proxy.alpn : [proxy.alpn];
        }
        return outbound;
    }

    if (type === 'vless') {
        const outbound = {
            tag,
            type: 'vless',
            server,
            server_port: serverPort,
            uuid: proxy.uuid || '',
        };
        if (proxy.flow) outbound.flow = proxy.flow;

        const network = proxy.network || '';
        if (network === 'ws') {
            const wsOpts = proxy['ws-opts'] || proxy.wsOpts;
            outbound.transport = {
                type: 'ws',
                path: wsOpts?.path || '/',
                headers: wsOpts?.headers || {},
            };
        } else if (network === 'grpc') {
            const grpcOpts = proxy['grpc-opts'] || proxy.grpcOpts;
            outbound.transport = {
                type: 'grpc',
                service_name: grpcOpts?.['grpc-service-name'] || grpcOpts?.serviceName || 'grpc',
            };
        } else if (network === 'httpupgrade') {
            const httpupgradeOpts = proxy['httpupgrade-opts'] || proxy.httpupgradeOpts;
            outbound.transport = {
                type: 'httpupgrade',
                path: httpupgradeOpts?.path || '/',
                host: httpupgradeOpts?.host || '',
            };
        }

        if (proxy.tls || proxy.sni || proxy.servername) {
            outbound.tls = {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            };

            const fingerprint = proxy['client-fingerprint'] || proxy.clientFingerprint || proxy.fp;
            if (fingerprint) {
                outbound.tls.utls = {
                    enabled: true,
                    fingerprint: fingerprint,
                };
            }

            const realityOpts = proxy['reality-opts'] || proxy.realityOpts;
            if (realityOpts) {
                outbound.tls.reality = {
                    enabled: true,
                    public_key: realityOpts['public-key'] || realityOpts.publicKey || '',
                    short_id: realityOpts['short-id'] || realityOpts.shortId || '',
                };
                // spider_x 为 Xray 专有字段，官方 sing-box 内核会拒绝（unknown field），故不输出
            }
        }
        return outbound;
    }

    if (type === 'hysteria2' || type === 'hy2') {
        return {
            tag,
            type: 'hysteria2',
            server,
            server_port: serverPort,
            password: proxy.password || '',
            tls: {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            },
        };
    }

    if (type === 'tuic') {
        const outbound = {
            tag,
            type: 'tuic',
            server,
            server_port: serverPort,
            uuid: proxy.uuid || '',
            password: proxy.password || '',
            tls: {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            },
        };
        if (proxy.alpn) outbound.tls.alpn = Array.isArray(proxy.alpn) ? proxy.alpn : [proxy.alpn];
        const congestionControl =
            proxy['congestion-control'] || proxy['congestion-controller'] || proxy.congestion;
        if (congestionControl) outbound.congestion_control = congestionControl;
        // sing-box TUIC 支持 udp_relay_mode（仅 native / quic 两个合法值），
        // 其他取值一律丢弃，避免解码失败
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
        return outbound;
    }

    if (type === 'wireguard') {
        return {
            tag,
            type: 'wireguard',
            server,
            server_port: serverPort,
            local_address: Array.isArray(proxy.ip) ? proxy.ip : proxy.ip ? [proxy.ip] : [],
            private_key: proxy['private-key'] || '',
            peer_public_key: proxy['public-key'] || '',
            pre_shared_key: proxy['preshared-key'] || '',
        };
    }

    return null;
}

function mapGroupType(type) {
    const normalized = String(type || '').toLowerCase();
    if (normalized === 'select') return 'selector';
    if (normalized === 'url-test') return 'urltest';
    if (normalized === 'load-balance') return 'selector';
    return 'selector';
}

function buildGroupOutbounds(groups) {
    return groups.map((group) => {
        const mappedType = mapGroupType(group.type);
        const rawMembers = Array.isArray(group.members) ? group.members.filter(Boolean) : [];
        const outbound = {
            tag: sanitizeTag(group.name),
            type: mappedType,
            outbounds: ['urltest'].includes(mappedType)
                ? rawMembers.filter(
                      (member) =>
                          !['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS'].includes(
                              String(member).toUpperCase()
                          )
                  )
                : rawMembers,
        };

        if (mappedType === 'urltest') {
            outbound.url = group.options?.url || 'http://www.gstatic.com/generate_204';
            outbound.interval = `${group.options?.interval || 300}s`;
        }

        if (outbound.outbounds.length > 0) {
            outbound.default = outbound.outbounds[0];
        }

        return outbound;
    });
}

function mapRuleToSingbox(rule) {
    const type = String(rule.type || '').toLowerCase();
    if (type === 'rule-set') {
        return {
            rule_set: sanitizeTag(`${rule.policy}_${rule.value}`),
            outbound: rule.policy,
        };
    }
    if (type === 'geoip') {
        const value = String(rule.value || 'cn').toLowerCase();
        return {
            rule_set: [`geoip-${value}`],
            outbound: rule.policy,
        };
    }
    if (type === 'geosite') {
        const value = String(rule.value || 'cn').toLowerCase();
        return {
            rule_set: [`geosite-${value}`],
            outbound: rule.policy,
        };
    }
    if (type === 'match' || type === 'final') {
        return {
            outbound: rule.policy,
        };
    }
    if (type === 'domain-suffix') {
        return {
            domain_suffix: [rule.value],
            outbound: rule.policy,
        };
    }
    if (type === 'domain-keyword') {
        return {
            domain_keyword: [rule.value],
            outbound: rule.policy,
        };
    }
    return null;
}

function detectRuleSetFormat(url) {
    const raw = String(url || '')
        .trim()
        .toLowerCase();
    if (!raw) return 'source';
    return raw.endsWith('.srs') ? 'binary' : 'source';
}

function buildRuleSets(rules, { isChinaClient = false } = {}) {
    const remoteRuleSets = rules
        .filter(
            (rule) =>
                String(rule.type || '').toLowerCase() === 'rule-set' && rule.source === 'remote'
        )
        .map((rule) => ({
            tag: sanitizeTag(`${rule.policy}_${rule.value}`),
            type: 'remote',
            format: detectRuleSetFormat(rule.value),
            url: pinRemoteRuleUrl(rule.value, { isChinaClient }),
            update_interval: '24h',
            download_detour: DNS_PROXY_GROUP,
        }));

    const implicitRuleSets = [];
    const seen = new Set();

    rules.forEach((rule) => {
        const type = String(rule.type || '').toLowerCase();
        if (type === 'geoip' || type === 'geosite') {
            const value = String(rule.value || 'cn').toLowerCase();
            const tag = `${type}-${value}`;
            if (!seen.has(tag)) {
                seen.add(tag);
                implicitRuleSets.push({
                    tag,
                    type: 'remote',
                    format: 'binary',
                    url:
                        type === 'geoip'
                            ? pinRemoteRuleUrl(
                                  `https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-${value}.srs`
                              )
                            : pinRemoteRuleUrl(
                                  `https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-${value}.srs`
                              ),
                    update_interval: '24h',
                    download_detour: DNS_PROXY_GROUP,
                });
            }
        }
    });

    return [...remoteRuleSets, ...implicitRuleSets];
}

export function renderSingboxFromTemplateModel(model, options = {}) {
    const normalizedModel = normalizeUnifiedTemplateModel(model);
    const nodeList = typeof options.nodeList === 'string' ? options.nodeList : '';
    const proxyUrls = nodeList
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'));
    const proxies =
        Array.isArray(normalizedModel.proxies) && normalizedModel.proxies.length > 0
            ? normalizedModel.proxies
            : urlsToClashProxies(proxyUrls);
    const proxyOutbounds = proxies.map(buildOutbound).filter(Boolean);
    // Fork modern 配置为基线：INI 模板的分组/规则/customDnsOverride 不再
    // 映射到 sing-box（buildGroupOutbounds/mapRuleToSingbox/buildRuleSets
    // 保留未用，其中含上游 isChinaClient 镜像逻辑；modern rule-set 走
    // pinRemoteRuleUrl 固定镜像，不随 isChinaClient 切换）。上游嗅探/
    // localhost/DNS 出口由 applyUpstreamSingboxEnhancements 叠加。
    const config = applyUpstreamSingboxEnhancements(buildModernSingboxConfig(proxyOutbounds));

    return JSON.stringify(config, null, 2) + '\n';
}
