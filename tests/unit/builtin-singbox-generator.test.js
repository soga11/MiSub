import { describe, it, expect } from 'vitest';
import { generateBuiltinSingboxConfig } from '../../functions/modules/subscription/builtin-singbox-generator.js';

const SS2022_V2RAY_PLUGIN_NODE =
    'ss://MjAyMi1ibGFrZTMtYWVzLTI1Ni1nY206TldSak1UVmxNVFZtTWpnMU5HRTVaRGsxT1dJd1pUUm1ZbVJrTnpkaU5qTT0@cf.090227.xyz:8080?plugin=v2ray-plugin%3Bmode%3Dwebsocket%3Bhost%3Dss.2227tsj.workers.dev%3Bpath%3D%2F%3Fenc%5C%3D2022-blake3-aes-256-gcm%3Bmux%3D0#2022-blake3-aes-256-gcm';

describe('Built-in Sing-box generator', () => {
    it('should generate a JSON config with outbounds', () => {
        const result = generateBuiltinSingboxConfig(
            ['trojan://password@1.2.3.4:443#TestNode', 'trojan://password@1.2.3.5:443#JPNode'].join(
                '\n'
            )
        );
        const parsed = JSON.parse(result);

        expect(Array.isArray(parsed.outbounds)).toBe(true);
        expect(parsed.outbounds.some((outbound) => outbound.tag.endsWith('TestNode'))).toBe(true);
        expect(parsed.outbounds.some((outbound) => outbound.tag === '🚀 节点选择')).toBe(true);
        expect(parsed.outbounds.some((outbound) => outbound.tag === '📹 油管视频')).toBe(true);
        expect(parsed.outbounds.some((outbound) => outbound.tag === '🍎 苹果服务')).toBe(true);
        expect(parsed.outbounds.some((outbound) => outbound.tag === '💬 ChatGPT')).toBe(true);
        expect(
            parsed.outbounds.some(
                (outbound) => outbound.tag === '🇭🇰 香港负载' && outbound.type === 'urltest'
            )
        ).toBe(true);
        expect(parsed.route.final).toBe('🐟 漏网之鱼');

        const mainGroup = parsed.outbounds.find((outbound) => outbound.tag === '🚀 节点选择');
        expect(mainGroup?.outbounds).toEqual(
            expect.arrayContaining(['♻️ 自动选择', '👋 手动选择', '🇭🇰 香港负载', '🇨🇳 台湾负载'])
        );

        const manualGroup = parsed.outbounds.find((outbound) => outbound.tag === '👋 手动选择');
        expect(manualGroup?.type).toBe('selector');
        expect(manualGroup?.outbounds?.length).toBeGreaterThan(0);

        const autoGroup = parsed.outbounds.find((outbound) => outbound.tag === '♻️ 自动选择');
        expect(autoGroup?.type).toBe('urltest');
        expect(autoGroup?.outbounds?.length).toBeGreaterThan(0);

        const youtubeGroup = parsed.outbounds.find((outbound) => outbound.tag === '📹 油管视频');
        expect(youtubeGroup?.outbounds).toEqual(
            expect.arrayContaining(['🛡️ 去广告', '👋 手动选择', '♻️ 自动选择', '🚀 节点选择'])
        );
        expect(youtubeGroup?.outbounds?.[0]).toBe('🛡️ 去广告');

        const chatgptGroup = parsed.outbounds.find((outbound) => outbound.tag === '💬 ChatGPT');
        expect(chatgptGroup?.outbounds).toEqual(
            expect.arrayContaining(['🇨🇳 台湾负载', '👋 手动选择', '♻️ 自动选择', '🚀 节点选择'])
        );
        expect(chatgptGroup?.outbounds?.[0]).toBe('🇨🇳 台湾负载');
    });

    it('should include a tun inbound for sing-box Android client deployment', () => {
        const result = generateBuiltinSingboxConfig('trojan://password@1.2.3.4:443#AndroidNode');
        const parsed = JSON.parse(result);

        expect(parsed.inbounds).toEqual([
            expect.objectContaining({
                type: 'tun',
                tag: 'tun-in',
                auto_route: true,
                strict_route: true,
            }),
            expect.objectContaining({
                type: 'mixed',
                tag: 'mixed-in',
                listen: '127.0.0.1',
                listen_port: 2334,
            }),
        ]);
        expect(parsed.inbounds[0].stack).toBeUndefined();
        expect(parsed.inbounds[0].address).toEqual(
            expect.arrayContaining(['172.19.0.1/30', 'fdfe:dcba:9876::1/126'])
        );
        expect(parsed.route.auto_detect_interface).toBe(true);
        expect(parsed.route.default_domain_resolver).toEqual({ server: 'local' });
        expect(parsed.dns.rules).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ query_type: ['A', 'AAAA'], server: 'fakeip' }),
            ])
        );
        expect(parsed.dns.rules).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    rule_set: 'geosite-cn',
                    server: 'local',
                }),
            ])
        );
        expect(parsed.route.rule_set).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ tag: 'geosite-cn', type: 'remote', format: 'binary' }),
            ])
        );
        expect(parsed.dns.servers.find((server) => server.tag === 'remote')?.detour).toBe(
            '🚀 节点选择'
        );
    });

    it('should enable TLS for https and socks5-tls', () => {
        const result = generateBuiltinSingboxConfig(
            [
                'https://user:***@1.2.3.4:443#HttpsNode',
                'https://user:pass@9.8.7.6:443?allowInsecure=1#TlsHttpNode',
                'socks5://user:pass@5.6.7.8:1080#PlainSocks',
                'socks5://user:pass@5.6.7.8:1081?tls=1#TlsSocks',
            ].join('\n')
        );
        const parsed = JSON.parse(result);
        const httpsNode = parsed.outbounds.find((outbound) => outbound.tag.endsWith('HttpsNode'));
        const socksNode = parsed.outbounds.find((outbound) => outbound.tag.endsWith('TlsSocks'));
        const tlsHttpNode = parsed.outbounds.find((outbound) => outbound.tag.endsWith('TlsHttpNode'));

        expect(httpsNode?.tls?.enabled).toBe(true);
        expect(socksNode?.tls?.enabled).toBe(true);
        expect(tlsHttpNode?.tls?.enabled).toBe(true);
        expect(tlsHttpNode?.tls?.insecure).toBe(true);
    });

    it('uses split DNS server objects while preserving Trojan websocket transport', () => {
        const result = generateBuiltinSingboxConfig(
            'trojan://password@1.2.3.4:443?type=ws&path=%2Fws&host=example.com&sni=example.org#TrojanWS'
        );
        const parsed = JSON.parse(result);
        const trojanNode = parsed.outbounds.find((outbound) => outbound.tag.endsWith('TrojanWS'));

        expect(parsed.dns.servers).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ tag: 'local', type: 'https', server: '223.5.5.5' }),
                expect.objectContaining({
                    tag: 'remote',
                    type: 'https',
                    server: '8.8.8.8',
                    detour: '🚀 节点选择',
                }),
                expect.objectContaining({ tag: 'fakeip', type: 'fakeip' }),
            ])
        );
        expect(parsed.dns.servers.every((server) => !Object.hasOwn(server, 'address'))).toBe(true);
        // rule-set download_detour 引用的 DNS 出口选择器必须真实存在
        const dnsExit = parsed.outbounds.find((outbound) => outbound.tag === '🌐 DNS 出口');
        expect(dnsExit?.type).toBe('selector');
        expect(dnsExit?.outbounds).toContain('🚀 节点选择');
        expect(
            parsed.route.rule_set.every(
                (ruleSet) =>
                    !ruleSet.download_detour ||
                    parsed.outbounds.some((outbound) => outbound.tag === ruleSet.download_detour)
            )
        ).toBe(true);
        expect(trojanNode?.type).toBe('trojan');
        expect(trojanNode?.tls?.enabled).toBe(true);
        expect(trojanNode?.tls?.server_name).toBe('example.org');
        expect(trojanNode?.transport?.type).toBe('ws');
        expect(trojanNode?.transport?.path).toBe('/ws');
        expect(trojanNode?.transport?.headers?.Host).toBe('example.com');
    });

    it('uses encrypted foreign DNS in both clean and polluted modes', () => {
        // 上游 Safe-DNS 的 dns-foreign-1/DNS 出口 detour 结构已被 fork
        // modern 基线取代：两种模式下境外解析均为经节点选择的 DoH，
        // 国内域名走 local，dnsMode 不得把境外解析降级为明文。
        for (const dnsMode of ['clean', 'polluted']) {
            const parsed = JSON.parse(
                generateBuiltinSingboxConfig('trojan://password@1.2.3.4:443#Trojan', { dnsMode })
            );
            expect(parsed.dns.servers).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        tag: 'remote',
                        type: 'https',
                        server: '8.8.8.8',
                        detour: '🚀 节点选择',
                    }),
                    expect.objectContaining({ tag: 'local', type: 'https', server: '223.5.5.5' }),
                ])
            );
            expect(parsed.dns.final).toBe('remote');
            expect(parsed.dns.rules).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ rule_set: 'geosite-cn', server: 'local' }),
                ])
            );
        }
    });

    it('sniffs domain from hardcoded-IP connections as the first route rule', () => {
        const parsed = JSON.parse(
            generateBuiltinSingboxConfig('trojan://password@1.2.3.4:443#Trojan', {
                ruleLevel: 'relay',
            })
        );

        expect(parsed.route.rules[0]).toEqual({ action: 'sniff' });
        // fork modern 顺序：嗅探后先 hijack-dns/resolve，再 clash_mode 与
        // 私有网段/localhost 直连（上游为嗅探后紧接私有网段直连）
        expect(parsed.route.rules[1]).toMatchObject({ action: 'hijack-dns' });
        expect(parsed.route.rules).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ ip_is_private: true, outbound: 'DIRECT' }),
                expect.objectContaining({ domain_suffix: ['localhost'], outbound: 'DIRECT' }),
            ])
        );
    });

    it('uses the modern remote/local/fakeip DNS baseline', () => {
        const parsed = JSON.parse(
            generateBuiltinSingboxConfig('trojan://password@1.2.3.4:443#Trojan', {
                ruleLevel: 'relay',
            })
        );
        expect(parsed.dns.servers).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    tag: 'remote',
                    type: 'https',
                    server: '8.8.8.8',
                    detour: '🚀 节点选择',
                }),
                expect.objectContaining({ tag: 'local', type: 'https', server: '223.5.5.5' }),
                expect.objectContaining({ tag: 'fakeip', type: 'fakeip' }),
            ])
        );
        expect(parsed.dns.final).toBe('remote');
        expect(parsed.dns.rules[0]).toEqual({
            query_type: ['A', 'AAAA'],
            rewrite_ttl: 1,
            server: 'fakeip',
        });
    });

    it('should map anytls outbound', () => {
        const result = generateBuiltinSingboxConfig(
            'anytls://pass-anytls@anytls.example.com:443/?sni=example.com&allowInsecure=1#AnyTLSNode'
        );
        const parsed = JSON.parse(result);
        const anytlsNode = parsed.outbounds.find((outbound) => outbound.tag.endsWith('AnyTLSNode'));

        expect(anytlsNode?.type).toBe('anytls');
        expect(anytlsNode?.server).toBe('anytls.example.com');
        expect(anytlsNode?.server_port).toBe(443);
        expect(anytlsNode?.password).toBe('pass-anytls');
        expect(anytlsNode?.tls?.enabled).toBe(true);
        expect(anytlsNode?.tls?.server_name).toBe('example.com');
        expect(anytlsNode?.tls?.insecure).toBe(true);
    });

    it('should map SS2022 v2ray-plugin websocket with SIP003 fields instead of an invalid transport', () => {
        const result = generateBuiltinSingboxConfig(SS2022_V2RAY_PLUGIN_NODE);
        const parsed = JSON.parse(result);
        const ssNode = parsed.outbounds.find((outbound) => outbound.type === 'shadowsocks');

        expect(ssNode?.method).toBe('2022-blake3-aes-256-gcm');
        expect(ssNode?.plugin).toBe('v2ray-plugin');
        expect(ssNode?.plugin_opts).toBe(
            'mode=websocket;host=ss.2227tsj.workers.dev;path=/?enc=2022-blake3-aes-256-gcm'
        );
        expect(ssNode?.transport).toBeUndefined();
        expect(ssNode?.tls).toBeUndefined();
    });

    it('keeps TUIC udp_relay_mode (native/quic) in sing-box output', () => {
        const result = generateBuiltinSingboxConfig(
            'tuic://uuid-tuic:pass-tuic@tuic.example.com:443?sni=tuic.example.com&congestion_control=bbr&udp_relay_mode=quic#TUICNode'
        );
        const parsed = JSON.parse(result);
        const tuicNode = parsed.outbounds.find((outbound) => outbound.tag.endsWith('TUICNode'));

        expect(tuicNode?.type).toBe('tuic');
        expect(tuicNode?.udp_relay_mode).toBe('quic');
    });

    it('should use rule_set for geoip instead of deprecated geoip field (sing-box 1.12+)', () => {
        const result = generateBuiltinSingboxConfig('trojan://password@1.2.3.4:443#TestNode');
        const parsed = JSON.parse(result);

        // No rule should have a direct geoip field
        const geoipRules = parsed.route.rules.filter((r) => r.geoip !== undefined);
        expect(geoipRules).toHaveLength(0);

        // Should have a geoip-cn rule_set reference instead
        const geoipRuleSet = parsed.route.rules.filter((r) => r.rule_set === 'geoip-cn');
        expect(geoipRuleSet).toHaveLength(1);
        expect(geoipRuleSet[0].outbound).toBe('DIRECT');

        // Should have geoip-cn in the rule_set definitions
        const geoipProvider = parsed.route.rule_set.find((rs) => rs.tag === 'geoip-cn');
        expect(geoipProvider).toBeDefined();
        expect(geoipProvider.type).toBe('remote');
        expect(geoipProvider.url).toContain('sing-geoip');
        expect(geoipProvider.format).toBe('binary');
    });
});
