import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'

vi.mock('../api', () => ({
  ApiError: class extends Error { code = 'x' },
  logout: vi.fn(),
  getAlerts: vi.fn().mockResolvedValue([]),
  getSettings: vi.fn(),
  getServers: vi.fn(),
  putSettings: vi.fn(),
  sendTestEmail: vi.fn(),
  testBark: vi.fn(),
  createServer: vi.fn(),
  updateServer: vi.fn(),
  deleteServer: vi.fn(),
}))
vi.mock('../toast', () => ({ toast: vi.fn() }))
import { createServer, deleteServer, getSettings, getServers, putSettings, sendTestEmail, testBark, updateServer } from '../api'
import { toast } from '../toast'
import type { PanelSettings, ServerSummary } from '../types'
import SettingsView from './SettingsView.vue'

const settings: PanelSettings = {
  smtp_host: 'smtp.example.com', smtp_port: 465, smtp_user: 'panel@x.com',
  smtp_from: '', smtp_to: ['a@x.com', 'b@x.com'],
  // 用非默认值钉住 fillForm 回填：与表单初始默认值重合则漏写回填也会假绿
  bark_server: 'https://bark.example.com', bark_group: 'alerts', bark_level: 'critical',
  threshold_warn: 0.8, threshold_critical: 0.95,
  threshold_disk: 0.9, threshold_mem: 0.92,
  alert_duration_seconds: 300,
  sample_interval_seconds: 300, timezone: 'Asia/Shanghai',
  // 非默认值钉住 fillForm：默认 remain/on，漏写回填会假绿
  traffic_display: 'used', traffic_pace: 'off',
  smtp_pass_set: false,
  bark_key_set: false,
}

const server = {
  id: 1, name: '东京机', veid: '9000001', position: 1,
  node_location: null, os: null, vm_type: null, ip_addresses: [],
  plan_disk: null, plan_ram: null, plan_swap: null,
  traffic: { used: null, quota: 0, next_reset: null },
  latest: null, stale: true,
} as unknown as ServerSummary

function threeServers(): ServerSummary[] {
  return [
    { ...server, id: 1, name: 'A', veid: '1', position: 1 },
    { ...server, id: 2, name: 'B', veid: '2', position: 2 },
    { ...server, id: 3, name: 'C', veid: '3', position: 3 },
  ]
}

beforeEach(() => {
  vi.mocked(getSettings).mockReset().mockResolvedValue({ ...settings })
  vi.mocked(getServers).mockReset().mockResolvedValue([server])
  vi.mocked(putSettings).mockReset().mockResolvedValue({ ...settings })
  vi.mocked(sendTestEmail).mockReset().mockResolvedValue({ ok: true })
  vi.mocked(testBark).mockReset().mockResolvedValue({ ok: true })
  vi.mocked(createServer).mockReset().mockResolvedValue(server)
  vi.mocked(updateServer).mockReset().mockResolvedValue(server)
  vi.mocked(deleteServer).mockReset().mockResolvedValue(undefined)
  vi.mocked(toast).mockReset()
})

function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div/>' } },
      { path: '/settings', component: { template: '<div/>' } },
    ],
  })
  return mount(SettingsView, { global: { plugins: [router], stubs: { TopBar: true } } })
}

const input = (w: ReturnType<typeof mountView>, label: string) =>
  w.find(`input[aria-label="${label}"]`)

const clearBarkButton = (w: ReturnType<typeof mountView>) =>
  w.findAll('form.panel button').find(b => b.text() === '清除 Key 并停用 Bark')

async function mountWithBark() {
  vi.mocked(getSettings).mockResolvedValue({ ...settings, bark_key_set: true })
  const w = mountView()
  await flushPromises()
  return w
}

describe('SettingsView', () => {
  it('加载渲染：SMTP 值、收件人逗号串、阈值百分比、服务器表', async () => {
    const w = mountView()
    await vi.waitFor(() => expect((input(w, 'SMTP 主机').element as HTMLInputElement).value).toBe('smtp.example.com'))
    expect((input(w, '收件人').element as HTMLInputElement).value).toBe('a@x.com, b@x.com')
    expect((input(w, '预警阈值%').element as HTMLInputElement).value).toBe('80')
    expect((input(w, '磁盘阈值%').element as HTMLInputElement).value).toBe('90')
    expect((input(w, '内存阈值%').element as HTMLInputElement).value).toBe('92')
    expect(w.text()).toContain('东京机')
    expect(w.text()).toContain('9000001')
    expect(w.findAll('th').map((th) => th.text())).toEqual(['位置', '昵称', 'VEID', '操作'])
    expect(w.find('.tbl').text()).not.toContain('API Key')
    expect(w.find('.tbl').text()).not.toContain('●●●●●●')
    expect((input(w, 'Bark 服务器').element as HTMLInputElement).value).toBe('https://bark.example.com')
    const barkKey = input(w, 'Bark Device Key').element as HTMLInputElement
    expect(barkKey.value).toBe('')
    expect(barkKey.type).toBe('password')
    expect(barkKey.placeholder).toBe('未设置')
    expect(clearBarkButton(w)).toBeUndefined()
    expect((input(w, 'Bark 分组').element as HTMLInputElement).value).toBe('alerts')
    expect((w.find('select[aria-label="Bark 级别"]').element as HTMLSelectElement).value).toBe('critical')
    expect(w.text()).toContain('配置 Bark 后，告警通知只走 Bark，邮件停用')
  })

  it('保存：阈值转小数、收件人拆数组、空密码字段省略', async () => {
    const w = mountView()
    await vi.waitFor(() => expect((input(w, 'SMTP 主机').element as HTMLInputElement).value).toBe('smtp.example.com'))
    await w.find('form.panel button[type="submit"]').trigger('submit')
    await vi.waitFor(() => expect(putSettings).toHaveBeenCalled())
    const body = vi.mocked(putSettings).mock.calls[0][0]
    expect(body.threshold_warn).toBe(0.8)
    expect(body.threshold_disk).toBe(0.9)
    expect(body.threshold_mem).toBe(0.92)
    expect(body.threshold_critical).toBe(0.95)
    expect(body.smtp_to).toEqual(['a@x.com', 'b@x.com'])
    expect(body.smtp_pass).toBeUndefined()
    expect(body.bark_server).toBe('https://bark.example.com')
    expect(body.bark_key).toBeUndefined()
    expect(body.bark_group).toBe('alerts')
    expect(body.bark_level).toBe('critical')
    expect(body.traffic_display).toBe('used')
    expect(body.traffic_pace).toBe('off')
  })

  it('通用卡片：非默认值回填，保存纳入额度字段', async () => {
    const w = mountView()
    await vi.waitFor(() => expect((input(w, 'SMTP 主机').element as HTMLInputElement).value).toBe('smtp.example.com'))
    expect((w.find('select[aria-label="额度显示"]').element as HTMLSelectElement).value).toBe('used')
    expect((w.find('select[aria-label="额度消耗节奏"]').element as HTMLSelectElement).value).toBe('off')
    expect(w.text()).toContain('通用')
    await w.find('form.panel button[type="submit"]').trigger('submit')
    await vi.waitFor(() => expect(putSettings).toHaveBeenCalled())
    const body = vi.mocked(putSettings).mock.calls[0][0]
    expect(body.traffic_display).toBe('used')
    expect(body.traffic_pace).toBe('off')
  })

  it('持续时长：渲染默认值、修改后随保存提交', async () => {
    const w = mountView()
    await vi.waitFor(() => expect((input(w, 'SMTP 主机').element as HTMLInputElement).value).toBe('smtp.example.com'))
    expect((input(w, '告警持续时长秒').element as HTMLInputElement).value).toBe('300')
    expect(w.find('.info svg').exists()).toBe(true)  // ⓘ 图标 + 悬停提示承载说明文案
    expect(w.find('.info .tip-box').text()).toContain('0 = 立即告警')
    await input(w, '告警持续时长秒').setValue('600')
    await w.find('form.panel button[type="submit"]').trigger('submit')
    await vi.waitFor(() => expect(putSettings).toHaveBeenCalled())
    expect(vi.mocked(putSettings).mock.calls[0][0].alert_duration_seconds).toBe(600)
  })

  it('Bark Device Key：已保存时 placeholder 提示留空保持不变，输入才写入 payload', async () => {
    vi.mocked(getSettings).mockResolvedValue({ ...settings, bark_key_set: true })
    const w = mountView()
    await vi.waitFor(() => expect((input(w, 'SMTP 主机').element as HTMLInputElement).value).toBe('smtp.example.com'))
    const barkKey = input(w, 'Bark Device Key').element as HTMLInputElement
    expect(barkKey.value).toBe('')
    expect(barkKey.placeholder).toBe('已保存，留空保持不变')
    await input(w, 'Bark Device Key').setValue('new-device-key')
    await w.find('form.panel button[type="submit"]').trigger('submit')
    await vi.waitFor(() => expect(putSettings).toHaveBeenCalled())
    expect(vi.mocked(putSettings).mock.calls[0][0].bark_key).toBe('new-device-key')
    // 保存成功后输入框复位，避免明文密钥残留在 DOM
    await vi.waitFor(() => expect((input(w, 'Bark Device Key').element as HTMLInputElement).value).toBe(''))
  })

  it('停用 Bark：确认后只清除 Key，保留其他未保存的设置', async () => {
    const w = await mountWithBark()
    const key = input(w, 'Bark Device Key')
    const group = input(w, 'Bark 分组')
    const smtpHost = input(w, 'SMTP 主机')
    await key.setValue('unsaved-key')
    await group.setValue('unsaved-group')
    await smtpHost.setValue('unsaved.example.com')
    expect(clearBarkButton(w)!.attributes('type')).toBe('button')
    await clearBarkButton(w)!.trigger('click')
    const dialog = w.get('[role="alertdialog"]')
    expect(dialog.text()).toContain('告警将恢复使用已配置的 SMTP')
    expect(dialog.text()).toContain('若未配置 SMTP，则不再发送外部通知')
    expect(putSettings).not.toHaveBeenCalled()

    await dialog.get('button.danger').trigger('click')
    await flushPromises()
    expect(putSettings).toHaveBeenCalledExactlyOnceWith({ bark_key: '' })
    expect(clearBarkButton(w)).toBeUndefined()
    expect(w.find('[role="alertdialog"]').exists()).toBe(false)
    expect(key.attributes('placeholder')).toBe('未设置')
    expect((key.element as HTMLInputElement).value).toBe('')
    expect((group.element as HTMLInputElement).value).toBe('unsaved-group')
    expect((smtpHost.element as HTMLInputElement).value).toBe('unsaved.example.com')
  })

  it('停用 Bark：取消时保留已设置状态，不提交请求', async () => {
    const w = await mountWithBark()
    await clearBarkButton(w)!.trigger('click')
    const dialog = w.get('[role="alertdialog"]')
    await dialog.findAll('button').find(b => b.text() === '取消')!.trigger('click')
    expect(w.find('[role="alertdialog"]').exists()).toBe(false)
    expect(clearBarkButton(w)!.attributes('disabled')).toBeUndefined()
    expect(input(w, 'Bark Device Key').attributes('placeholder')).toBe('已保存，留空保持不变')
    expect(putSettings).not.toHaveBeenCalled()
  })

  it('停用 Bark：请求失败时保留 Key 状态和输入，可以再次确认', async () => {
    vi.mocked(putSettings).mockRejectedValueOnce(new Error('请求失败'))
    const w = await mountWithBark()
    const key = input(w, 'Bark Device Key')
    await key.setValue('unsaved-key')
    await clearBarkButton(w)!.trigger('click')
    const confirm = w.get('[role="alertdialog"] button.danger')
    await confirm.trigger('click')
    await flushPromises()
    expect(key.attributes('placeholder')).toBe('已保存，留空保持不变')
    expect((key.element as HTMLInputElement).value).toBe('unsaved-key')
    expect(confirm.attributes('disabled')).toBeUndefined()

    await confirm.trigger('click')
    await flushPromises()
    expect(vi.mocked(putSettings).mock.calls).toEqual([[{ bark_key: '' }], [{ bark_key: '' }]])
    expect(clearBarkButton(w)).toBeUndefined()
  })

  it('停用 Bark：请求未完成时禁用保存、两种测试和重复确认', async () => {
    let finish!: () => void
    vi.mocked(putSettings).mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve({ ...settings })
    }))
    const w = await mountWithBark()
    const form = w.get('form.panel')
    await clearBarkButton(w)!.trigger('click')
    await w.get('[role="alertdialog"] button.danger').trigger('click')
    expect(form.findAll('button').every(b => b.element.disabled)).toBe(true)
    expect(w.get('[role="alertdialog"] button.danger').element).toHaveProperty('disabled', true)
    await form.trigger('submit')
    expect(putSettings).toHaveBeenCalledExactlyOnceWith({ bark_key: '' })
    expect(sendTestEmail).not.toHaveBeenCalled()
    expect(testBark).not.toHaveBeenCalled()
    finish()
    await flushPromises()
    expect(form.findAll('button').every(b => !b.element.disabled)).toBe(true)
  })

  it.each([
    ['发送测试邮件', sendTestEmail],
    ['发送测试推送', testBark],
  ] as const)('停用 Bark：保存及%s期间不可清除 Key', async (label, sendTest) => {
    let finishSave!: () => void
    let finishTest!: () => void
    vi.mocked(putSettings).mockReturnValueOnce(new Promise(resolve => {
      finishSave = () => resolve({ ...settings, bark_key_set: true })
    }))
    vi.mocked(sendTest).mockReturnValueOnce(new Promise(resolve => {
      finishTest = () => resolve({ ok: true })
    }))
    const w = await mountWithBark()
    await w.findAll('button').find(b => b.text().includes(label))!.trigger('click')
    expect(putSettings).toHaveBeenCalledTimes(1)
    expect(clearBarkButton(w)!.attributes('disabled')).toBeDefined()
    expect(sendTest).not.toHaveBeenCalled()
    finishSave()
    await flushPromises()
    expect(sendTest).toHaveBeenCalledTimes(1)
    expect(clearBarkButton(w)!.attributes('disabled')).toBeDefined()
    finishTest()
    await flushPromises()
    expect(clearBarkButton(w)!.attributes('disabled')).toBeUndefined()
  })

  it('测试邮件：先保存，保存失败则不发', async () => {
    const w = mountView()
    await vi.waitFor(() => expect((input(w, 'SMTP 主机').element as HTMLInputElement).value).toBe('smtp.example.com'))
    await w.findAll('button').find(b => b.text().includes('发送测试邮件'))!.trigger('click')
    await vi.waitFor(() => expect(sendTestEmail).toHaveBeenCalled())
    expect(putSettings).toHaveBeenCalled()

    vi.mocked(sendTestEmail).mockClear()
    vi.mocked(putSettings).mockClear()
    vi.mocked(putSettings).mockRejectedValueOnce(
      Object.assign(new Error('校验失败'), { code: 'invalid_threshold' }) as never)
    await w.findAll('button').find(b => b.text().includes('发送测试邮件'))!.trigger('click')
    await vi.waitFor(() => expect(putSettings).toHaveBeenCalled())
    expect(sendTestEmail).not.toHaveBeenCalled()
  })

  it('测试 Bark：先保存，保存失败则不发', async () => {
    const w = mountView()
    await vi.waitFor(() => expect((input(w, 'SMTP 主机').element as HTMLInputElement).value).toBe('smtp.example.com'))
    await w.findAll('button').find(b => b.text().includes('发送测试推送'))!.trigger('click')
    await vi.waitFor(() => expect(testBark).toHaveBeenCalled())
    expect(putSettings).toHaveBeenCalled()

    vi.mocked(testBark).mockClear()
    vi.mocked(putSettings).mockClear()
    vi.mocked(putSettings).mockRejectedValueOnce(
      Object.assign(new Error('校验失败'), { code: 'invalid_bark_server' }) as never)
    await w.findAll('button').find(b => b.text().includes('发送测试推送'))!.trigger('click')
    await vi.waitFor(() => expect(putSettings).toHaveBeenCalled())
    expect(testBark).not.toHaveBeenCalled()
  })

  it('添加服务器：填表提交后调 createServer', async () => {
    const w = mountView()
    await vi.waitFor(() => expect(w.text()).toContain('东京机'))
    await input(w, '新服务器昵称').setValue('新机器')
    await input(w, '新服务器 VEID').setValue('9000003')
    await input(w, '新服务器 API Key').setValue('key3')
    await w.find('form.add button[type="submit"]').trigger('submit')
    await vi.waitFor(() => expect(createServer).toHaveBeenCalledWith(
      { name: '新机器', veid: '9000003', api_key: 'key3' }))
    expect(w.text()).toContain('9000001')  // 列表仍在
  })

  it('删除服务器走确认弹窗，确认后调 deleteServer', async () => {
    const w = mountView()
    await vi.waitFor(() => expect(w.text()).toContain('东京机'))
    await w.findAll('button').find(b => b.text() === '删除')!.trigger('click')
    await vi.waitFor(() => expect(w.text()).toContain('删除服务器'))
    await w.findAll('button').find(b => b.text() === '删除' && b.element.closest('.btns') !== null)!.trigger('click')
    await vi.waitFor(() => expect(deleteServer).toHaveBeenCalledWith(1))
  })

  it('编辑服务器：预填、api_key 留空=不改，保存后行更新', async () => {
    vi.mocked(updateServer).mockReset().mockResolvedValue({
      ...server, name: '改名机',
    } as unknown as ServerSummary)
    const w = mountView()
    await vi.waitFor(() => expect(w.text()).toContain('东京机'))
    await w.findAll('button').find(b => b.text() === '编辑')!.trigger('click')
    const name = w.find('input[aria-label="昵称"]')
    expect((name.element as HTMLInputElement).value).toBe('东京机')
    expect((w.find('input[aria-label="API Key"]').element as HTMLInputElement).value).toBe('')
    await name.setValue('改名机')
    await w.findAll('button').find(b => b.text() === '保存' && b.element.closest('.ops') !== null)!.trigger('click')
    await vi.waitFor(() => expect(updateServer).toHaveBeenCalledWith(1, {
      name: '改名机', veid: '9000001', api_key: undefined,
    }))
    await vi.waitFor(() => expect(w.text()).toContain('改名机'))
  })

  it('上移/下移调用 updateServer 并刷新列表；首尾按钮禁用', async () => {
    const list = threeServers()
    vi.mocked(getServers).mockResolvedValue(list)
    const w = mountView()
    await vi.waitFor(() => expect(w.text()).toContain('A'))
    const ups = w.findAll('button[aria-label="上移"]')
    const downs = w.findAll('button[aria-label="下移"]')
    expect(ups).toHaveLength(3)
    expect(downs).toHaveLength(3)
    expect(ups[0].attributes('disabled')).toBeDefined()
    expect(downs[2].attributes('disabled')).toBeDefined()
    expect(ups[1].attributes('disabled')).toBeUndefined()
    expect(downs[0].attributes('disabled')).toBeUndefined()

    await ups[0].trigger('click')
    await downs[2].trigger('click')
    expect(updateServer).not.toHaveBeenCalled()

    vi.mocked(getServers).mockResolvedValue([
      { ...list[1], position: 1 },
      { ...list[0], position: 2 },
      { ...list[2], position: 3 },
    ])
    await ups[1].trigger('click')
    await vi.waitFor(() => expect(updateServer).toHaveBeenCalledWith(2, { position: 1 }))
    await vi.waitFor(() => expect(vi.mocked(getServers).mock.calls.length).toBeGreaterThan(1))
    expect(w.findAll('.server-name').map((td) => td.text())).toEqual(['B', 'A', 'C'])
  })

  it('输入合法位置号提交，非法则提示且不调 API', async () => {
    const list = threeServers()
    vi.mocked(getServers).mockResolvedValue(list)
    const w = mountView()
    await vi.waitFor(() => expect(w.text()).toContain('A'))
    const inputs = w.findAll('input[aria-label="位置号"]')
    expect(inputs).toHaveLength(3)

    vi.mocked(getServers).mockResolvedValue([
      { ...list[2], position: 1 },
      { ...list[0], position: 2 },
      { ...list[1], position: 3 },
    ])
    await inputs[2].setValue('1')
    await inputs[2].trigger('change')
    await vi.waitFor(() => expect(updateServer).toHaveBeenCalledWith(3, { position: 1 }))

    vi.mocked(updateServer).mockClear()
    vi.mocked(toast).mockClear()
    const first = w.findAll('input[aria-label="位置号"]')[0]
    await first.setValue('0')
    await first.trigger('change')
    expect(updateServer).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalled()
    expect((first.element as HTMLInputElement).value).toBe('1')

    await first.setValue('9')
    await first.trigger('change')
    expect(updateServer).not.toHaveBeenCalled()
    expect((first.element as HTMLInputElement).value).toBe('1')

    await first.setValue('1.5')
    await first.trigger('change')
    expect(updateServer).not.toHaveBeenCalled()
  })

  it('改序 PATCH 失败：提示、列表与输入保持原值', async () => {
    const list = threeServers()
    vi.mocked(getServers).mockResolvedValueOnce(list)
    const w = mountView()
    await vi.waitFor(() => expect(w.text()).toContain('A'))
    const callsBefore = vi.mocked(getServers).mock.calls.length
    vi.mocked(updateServer).mockRejectedValueOnce(new Error('boom'))
    const first = w.findAll('input[aria-label="位置号"]')[0]
    await first.setValue('3')
    await first.trigger('change')
    await vi.waitFor(() => expect(updateServer).toHaveBeenCalledWith(1, { position: 3 }))
    await vi.waitFor(() => expect(toast).toHaveBeenCalled())
    expect((first.element as HTMLInputElement).value).toBe('1')
    expect(w.findAll('.server-name').map((td) => td.text())).toEqual(['A', 'B', 'C'])
    expect(vi.mocked(getServers).mock.calls.length).toBe(callsBefore)
  })

  it('改序 PATCH 成功但刷新失败：本地按目标位重排，界面与后端一致', async () => {
    const list = threeServers()
    vi.mocked(getServers)
      .mockResolvedValueOnce(list)
      .mockRejectedValueOnce(new Error('net'))
    const w = mountView()
    await vi.waitFor(() => expect(w.text()).toContain('A'))
    await w.findAll('button[aria-label="下移"]')[0].trigger('click')
    await vi.waitFor(() => expect(updateServer).toHaveBeenCalledWith(1, { position: 2 }))
    await vi.waitFor(() => expect(w.findAll('.server-name').map((td) => td.text())).toEqual(['B', 'A', 'C']))
    expect(toast).toHaveBeenCalled()
    expect(w.findAll('input[aria-label="位置号"]').map((i) => (i.element as HTMLInputElement).value))
      .toEqual(['1', '2', '3'])
  })

  it('改序进行中禁用控件，连点只发一次 PATCH', async () => {
    const list = threeServers()
    vi.mocked(getServers).mockResolvedValue(list)
    let resolveUpdate: (v: ServerSummary) => void = () => {}
    vi.mocked(updateServer).mockImplementation(
      () => new Promise<ServerSummary>((r) => { resolveUpdate = r }),
    )
    const w = mountView()
    await vi.waitFor(() => expect(w.text()).toContain('A'))
    await w.findAll('button[aria-label="下移"]')[0].trigger('click')
    expect(updateServer).toHaveBeenCalledTimes(1)
    expect(w.findAll('button[aria-label="上移"]')[1].attributes('disabled')).toBeDefined()
    await w.findAll('button[aria-label="下移"]')[0].trigger('click')
    expect(updateServer).toHaveBeenCalledTimes(1)
    resolveUpdate(list[0])
    await vi.waitFor(() => expect(w.findAll('button[aria-label="上移"]')[1].attributes('disabled')).toBeUndefined())
  })

  it('空列表 colspan 为 4', async () => {
    vi.mocked(getServers).mockResolvedValue([])
    const w = mountView()
    await vi.waitFor(() => expect(w.text()).toContain('还没有服务器'))
    expect(w.find('td.empty').attributes('colspan')).toBe('4')
  })
})
