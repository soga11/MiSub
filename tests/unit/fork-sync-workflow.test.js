/**
 * 回归测试：本 fork 不启用自动同步上游工作流。
 *
 * 上游合并需人工解冲突并保留 fork 定制（sing-box socks5/anytls、节点行内编辑、
 * 克隆节点、Momo 模板等），自动 merge 会与定制冲突或静默覆盖，
 * 因此 fork-sync.yml 不保留，旧 sync-upstream.yml 只留停用占位。
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

describe('fork sync workflow (disabled in this fork)', () => {
    it('不保留上游自动同步工作流', () => {
        expect(existsSync(resolve(rootDir, '.github/workflows/fork-sync.yml'))).toBe(false);
    });

    it('旧同步工作流只剩停用占位，无定时触发与推送', () => {
        const workflow = readFileSync(
            resolve(rootDir, '.github/workflows/sync-upstream.yml'),
            'utf8'
        );
        expect(workflow).not.toContain('schedule:');
        expect(workflow).not.toContain('git merge');
        expect(workflow).not.toContain('git push');
        expect(workflow).not.toContain('contents: write');
    });
});
