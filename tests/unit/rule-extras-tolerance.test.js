import { describe, it, expect } from 'vitest';
import { parseIniTemplate } from '../../functions/modules/subscription/template-parsers/ini-template-parser.js';
import {
    renderClashFromIniTemplate,
    renderSurgeFromIniTemplate,
} from '../../functions/modules/subscription/template-pipeline.js';

const PROXIES = [
    {
        name: 'HK Node',
        type: 'ss',
        server: 'hk.example.com',
        port: 443,
        cipher: 'aes-128-gcm',
        password: 'test-password',
    },
];

const TEMPLATE = `
[custom]
ruleset=全球直连,[]GEOIP,private,no-resolve
ruleset=全球直连,[]IP-CIDR,17.0.0.0/8,no-resolve
ruleset=节点选择,[]GEOSITE,geolocation-!cn
ruleset=漏网之鱼,[]FINAL
custom_proxy_group=节点选择\`select\`[]DIRECT\`.*
custom_proxy_group=香港负载\`url-test\`(HK)\`http://cp.cloudflare.com/generate_204\`480,5,50
custom_proxy_group=台湾负载\`url-test\`(TW)\`http://cp.cloudflare.com/generate_204\`300,,50
custom_proxy_group=全球直连\`select\`[]DIRECT
custom_proxy_group=漏网之鱼\`select\`[]DIRECT\`[]节点选择
`;

describe('rule extras and tolerance parsing', () => {
    it('preserves no-resolve in Clash rules', () => {
        const rendered = renderClashFromIniTemplate(TEMPLATE, { proxies: PROXIES });
        expect(rendered).toContain('GEOIP,private,全球直连,no-resolve');
        expect(rendered).toContain('IP-CIDR,17.0.0.0/8,全球直连,no-resolve');
    });

    it('preserves no-resolve in Surge rules', () => {
        const rendered = renderSurgeFromIniTemplate(TEMPLATE, { proxies: PROXIES });
        expect(rendered).toContain('GEOIP,private,全球直连,no-resolve');
        expect(rendered).toContain('IP-CIDR,17.0.0.0/8,全球直连,no-resolve');
    });

    it('parses interval,timeout,tolerance as tolerance from the third segment', () => {
        const model = parseIniTemplate(TEMPLATE);
        const hk = model.groups.find((group) => group.name === '香港负载');
        expect(hk.options.interval).toBe(480);
        expect(hk.options.tolerance).toBe(50);
    });

    it('keeps interval,,tolerance parsing working', () => {
        const model = parseIniTemplate(TEMPLATE);
        const tw = model.groups.find((group) => group.name === '台湾负载');
        expect(tw.options.interval).toBe(300);
        expect(tw.options.tolerance).toBe(50);
    });
});
