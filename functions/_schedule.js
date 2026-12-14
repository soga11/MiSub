// 已停用：上游 v2.8 起 Cron 刷新统一走新链路，此旧入口保留为占位以覆盖旧文件。
export async function onRequest() {
    return new Response('Gone', { status: 410 });
}
