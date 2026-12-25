import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { buildSamplePdfBuffer, saveResumeBufferForSeed } from '#/lib/uploads'

const DB_SYMBOL = Symbol.for('recruiting.db.singleton')

function resolveDbPath(): string {
  if (process.env.RECRUITING_DB_PATH) {
    return process.env.RECRUITING_DB_PATH
  }
  const prodDir = '/app/data'
  if (process.env.NODE_ENV === 'production' || fs.existsSync(prodDir)) {
    return path.join(prodDir, 'recruiting.db')
  }
  return path.join(process.cwd(), 'data', 'recruiting.db')
}

function initSchema(db: Database.Database): void {
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      department_id INTEGER,
      department_name TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      salary_range TEXT NOT NULL DEFAULT '',
      employment_type TEXT NOT NULL DEFAULT 'full_time',
      headcount INTEGER NOT NULL DEFAULT 1,
      description_md TEXT NOT NULL DEFAULT '',
      owner_id INTEGER NOT NULL DEFAULT 1,
      owner_name TEXT NOT NULL DEFAULT '',
      owner_avatar TEXT NOT NULL DEFAULT '',
      interviewer_ids_json TEXT NOT NULL DEFAULT '[]',
      interviewers_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'open',
      public_enabled INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_jobs_slug ON jobs(slug);

    CREATE TABLE IF NOT EXISTS candidates (
      id TEXT PRIMARY KEY,
      application_code TEXT NOT NULL UNIQUE,
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      expected_salary TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'portal',
      intro TEXT NOT NULL DEFAULT '',
      stage TEXT NOT NULL DEFAULT 'new',
      reject_reason TEXT NOT NULL DEFAULT '',
      resume_file_id TEXT,
      resume_file_name TEXT NOT NULL DEFAULT '',
      resume_file_size INTEGER NOT NULL DEFAULT 0,
      resume_mime_type TEXT NOT NULL DEFAULT '',
      owner_id INTEGER NOT NULL DEFAULT 1,
      owner_name TEXT NOT NULL DEFAULT '',
      owner_avatar TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_candidates_job_stage ON candidates(job_id, stage);
    CREATE INDEX IF NOT EXISTS idx_candidates_stage ON candidates(stage, updated_at DESC);

    CREATE TABLE IF NOT EXISTS interviews (
      id TEXT PRIMARY KEY,
      candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      round_name TEXT NOT NULL DEFAULT '一面',
      scheduled_at TEXT NOT NULL,
      location_or_link TEXT NOT NULL DEFAULT '',
      interviewer_ids_json TEXT NOT NULL DEFAULT '[]',
      interviewers_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'scheduled',
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_interviews_candidate ON interviews(candidate_id, scheduled_at DESC);
    CREATE INDEX IF NOT EXISTS idx_interviews_scheduled ON interviews(status, scheduled_at ASC);

    CREATE TABLE IF NOT EXISTS evaluations (
      id TEXT PRIMARY KEY,
      interview_id TEXT REFERENCES interviews(id) ON DELETE SET NULL,
      candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
      reviewer_id INTEGER NOT NULL,
      reviewer_name TEXT NOT NULL DEFAULT '',
      reviewer_avatar TEXT NOT NULL DEFAULT '',
      score_skill INTEGER NOT NULL DEFAULT 4,
      score_communication INTEGER NOT NULL DEFAULT 4,
      score_culture INTEGER NOT NULL DEFAULT 4,
      recommendation TEXT NOT NULL DEFAULT 'recommend',
      comment TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_evaluations_candidate ON evaluations(candidate_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS uploaded_files (
      id TEXT PRIMARY KEY,
      candidate_id TEXT,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sys_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
}

function isoOffsetDays(days: number, hour = 10, minute = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}

function localDateTimeOffsetDays(days: number, hour = 14, minute = 30): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const hh = String(hour).padStart(2, '0')
  const mm = String(minute).padStart(2, '0')
  return `${y}-${m}-${day} ${hh}:${mm}`
}

function seedDemoDataIfEmpty(db: Database.Database): void {
  if (process.env.RECRUITING_SKIP_SEED === 'true') return
  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM jobs')
    .get() as { cnt: number }
  if (countRow.cnt > 0) return

  const year = new Date().getFullYear()
  const nowIso = new Date().toISOString()

  const pdf1 = buildSamplePdfBuffer(
    'Lin Chen - Senior Full-Stack Engineer Resume',
    'React 19 / TypeScript / Node.js / Go / Distributed Systems - 7 Years Experience',
  )
  const pdf2 = buildSamplePdfBuffer(
    'Zhou Sihan - Product Manager Resume',
    'Enterprise SaaS / Collaboration Tools / B2B Growth - 6 Years Experience',
  )

  try {
    saveResumeBufferForSeed({
      id: 'upl_demo_resume_001',
      candidateId: 'cnd_demo_001',
      originalName: '林晨-高级全栈工程师简历.pdf',
      buffer: pdf1,
    })
    saveResumeBufferForSeed({
      id: 'upl_demo_resume_002',
      candidateId: 'cnd_demo_003',
      originalName: '周思涵-产品经理作品集与简历.pdf',
      buffer: pdf2,
    })
  } catch {
    // ignore disk errors during read-only tests
  }

  const insertJob = db.prepare(`
    INSERT INTO jobs (
      id, slug, title, department_id, department_name, location, salary_range,
      employment_type, headcount, description_md,
      owner_id, owner_name, owner_avatar,
      interviewer_ids_json, interviewers_json,
      status, public_enabled, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const insertCandidate = db.prepare(`
    INSERT INTO candidates (
      id, application_code, job_id, name, phone, email, expected_salary,
      source, intro, stage, reject_reason,
      resume_file_id, resume_file_name, resume_file_size, resume_mime_type,
      owner_id, owner_name, owner_avatar, notes, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const insertInterview = db.prepare(`
    INSERT INTO interviews (
      id, candidate_id, job_id, round_name, scheduled_at, location_or_link,
      interviewer_ids_json, interviewers_json, status, notes, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const insertEval = db.prepare(`
    INSERT INTO evaluations (
      id, interview_id, candidate_id, reviewer_id, reviewer_name, reviewer_avatar,
      score_skill, score_communication, score_culture, recommendation, comment, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const insertUpload = db.prepare(`
    INSERT OR IGNORE INTO uploaded_files (
      id, candidate_id, original_name, stored_name, mime_type, size, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `)

  const tx = db.transaction(() => {
    // 3 个真实在招职位
    insertJob.run(
      'job_demo_001',
      'senior-fullstack-engineer',
      '高级全栈工程师',
      10,
      '研发中心',
      '上海 / 远程混合',
      '30K-48K · 15薪',
      'full_time',
      2,
      [
        '### 岗位职责',
        '- 负责 DooTask 企业协作平台核心插件与工作台架构设计与研发落地；',
        '- 主导 React / TypeScript 前端体验优化与 Node.js / Go 微服务性能治理；',
        '- 推动工程质量、自动化测试与 DevOps 交付效率持续提升。',
        '',
        '### 任职要求',
        '- 5 年以上全栈开发经验，精通 **React 19 / TypeScript / Tailwind CSS** 与后端工程实践；',
        '- 熟悉关系型数据库设计、容器化部署与 Web 安全（XSS / CSRF / 权限隔离）；',
        '- 具备良好的架构抽象能力与跨团队协作意识，有开源或 SaaS 协作产品经验加分。',
      ].join('\n'),
      1,
      '陈志远（技术招聘）',
      '',
      JSON.stringify([1]),
      JSON.stringify([{ userid: 1, nickname: '陈志远（技术招聘）' }]),
      'open',
      1,
      1,
      isoOffsetDays(-14),
      nowIso,
    )

    insertJob.run(
      'job_demo_002',
      'product-manager',
      '产品经理',
      20,
      '产品与设计部',
      '北京 / 上海',
      '25K-38K · 14薪',
      'full_time',
      1,
      [
        '### 岗位职责',
        '- 负责企业效率套件（项目协作、OKR、招聘与流程自动化）的产品规划与迭代；',
        '- 深入一线客户场景，完成需求调研、PRD 撰写与交互原型评审；',
        '- 建立核心业务指标体系，持续跟踪功能采用率与客户留存。',
        '',
        '### 任职要求',
        '- 3 年以上 B2B SaaS 或协同办公类产品经理经验；',
        '- 对交互细节与信息架构有高要求，能高效协同设计与研发团队交付高质量版本；',
        '- 具备清晰的数据分析与商业化落地思维。',
      ].join('\n'),
      1,
      '林语桐（HRBP）',
      '',
      JSON.stringify([1]),
      JSON.stringify([{ userid: 1, nickname: '林语桐（HRBP）' }]),
      'open',
      1,
      1,
      isoOffsetDays(-12),
      nowIso,
    )

    insertJob.run(
      'job_demo_003',
      'customer-success-manager',
      '客户成功经理',
      30,
      '商业化与增长部',
      '深圳',
      '18K-28K + 绩效奖金',
      'full_time',
      2,
      [
        '### 岗位职责',
        '- 负责中大型企业客户的上线实施、关键人培训与年度续费推进；',
        '- 梳理客户行业最佳实践，协助产品团队沉淀高频反馈与升级方案；',
        '- 协同销售团队发掘增购与跨部门扩展机会，达成高净留存率（NDR）。',
        '',
        '### 任职要求',
        '- 3 年以上企服 SaaS 客户成功或项目交付经验；',
        '- 具备出色的方案宣讲、沟通协调与风险预警能力；',
        '- 熟悉协同办公、项目管理或 HR SaaS 生态者优先。',
      ].join('\n'),
      1,
      '林语桐（HRBP）',
      '',
      JSON.stringify([1]),
      JSON.stringify([{ userid: 1, nickname: '林语桐（HRBP）' }]),
      'open',
      1,
      1,
      isoOffsetDays(-9),
      nowIso,
    )

    // 演示简历文件记录
    insertUpload.run(
      'upl_demo_resume_001',
      'cnd_demo_001',
      '林晨-高级全栈工程师简历.pdf',
      'upl_demo_resume_001.pdf',
      'application/pdf',
      pdf1.length,
      isoOffsetDays(-1),
    )
    insertUpload.run(
      'upl_demo_resume_002',
      'cnd_demo_003',
      '周思涵-产品经理作品集与简历.pdf',
      'upl_demo_resume_002.pdf',
      'application/pdf',
      pdf2.length,
      isoOffsetDays(-4),
    )

    // 6 位跨阶段演示候选人（覆盖 new / screening / interview_1 / interview_2 / offer / hired）
    insertCandidate.run(
      'cnd_demo_001',
      `RC-${year}0001`,
      'job_demo_001',
      '林晨',
      '138-1024-5678',
      'linchen.dev@example.com',
      '38K',
      'portal',
      '7 年全栈研发经验，曾主导千人级协作文档与低代码表单平台前端及 BFF 架构升级，熟悉 React 19、TypeScript、Node.js 与 SQLite/PostgreSQL 性能调优。',
      'new',
      '',
      'upl_demo_resume_001',
      '林晨-高级全栈工程师简历.pdf',
      pdf1.length,
      'application/pdf',
      1,
      '陈志远（技术招聘）',
      '',
      '官网门户自主投递，技术栈与岗位高度契合，建议优先安排初筛。',
      0,
      isoOffsetDays(-1, 11, 20),
      isoOffsetDays(-1, 11, 20),
    )

    insertCandidate.run(
      'cnd_demo_002',
      `RC-${year}0002`,
      'job_demo_003',
      '沈佳宁',
      '139-2208-3341',
      'shenjianing@example.com',
      '22K',
      'referral',
      '4 年企服 SaaS 客户成功经验，独立负责 60+ 中大型制造与互联网客户年度续费，平均 NDR 118%。',
      'screening',
      '',
      null,
      '',
      0,
      '',
      1,
      '林语桐（HRBP）',
      '',
      '内部同事推荐，已通过简历初筛，待敲定一面时间。',
      1,
      isoOffsetDays(-3, 15, 0),
      isoOffsetDays(-2, 10, 0),
    )

    insertCandidate.run(
      'cnd_demo_003',
      `RC-${year}0003`,
      'job_demo_002',
      '周思涵',
      '136-8890-4521',
      'zhousihan.pm@example.com',
      '32K',
      'portal',
      '6 年企业协作与审批流 SaaS 产品经理，主导 0-1 搭建多端插件开放生态与自动化工作流模块，对 B 端体验一致性有深度沉淀。',
      'interview_1',
      '',
      'upl_demo_resume_002',
      '周思涵-产品经理作品集与简历.pdf',
      pdf2.length,
      'application/pdf',
      1,
      '林语桐（HRBP）',
      '',
      '作品集逻辑清晰，已安排本周业务一面。',
      0,
      isoOffsetDays(-5, 9, 30),
      isoOffsetDays(-1, 16, 10),
    )

    insertCandidate.run(
      'cnd_demo_004',
      `RC-${year}0004`,
      'job_demo_001',
      '陆明轩',
      '137-6612-9087',
      'lumingxuan@example.com',
      '42K',
      'direct',
      '8 年全栈与架构经验，擅长高并发即时通讯、Electron 桌面端与微服务治理，带过 6 人前端小组。',
      'interview_2',
      '',
      null,
      '',
      0,
      '',
      1,
      '陈志远（技术招聘）',
      '',
      '一面算法与系统设计表现优秀，已推进至技术复试。',
      1,
      isoOffsetDays(-7, 14, 0),
      isoOffsetDays(-1, 18, 0),
    )

    insertCandidate.run(
      'cnd_demo_005',
      `RC-${year}0005`,
      'job_demo_003',
      '许知夏',
      '158-0091-7762',
      'xuzhixia@example.com',
      '25K',
      'agency',
      '5 年企业数字化项目交付与大客户成功负责人，具备强数据分析和跨部门推动力。',
      'offer',
      '',
      null,
      '',
      0,
      '',
      1,
      '林语桐（HRBP）',
      '',
      '三轮面试全票通过，已发送正式 Offer，预计下周确认入职日期。',
      1,
      isoOffsetDays(-10, 10, 0),
      isoOffsetDays(-1, 11, 0),
    )

    insertCandidate.run(
      'cnd_demo_006',
      `RC-${year}0006`,
      'job_demo_001',
      '顾承泽',
      '186-2103-4490',
      'guchengze@example.com',
      '36K',
      'referral',
      '6 年 React + Node.js 工程专家，开源社区活跃贡献者，擅长模块化架构与设计系统建设。',
      'hired',
      '',
      null,
      '',
      0,
      '',
      1,
      '陈志远（技术招聘）',
      '',
      '已完成入职报到，分配至核心协作研发团队。',
      1,
      isoOffsetDays(-13, 16, 30),
      isoOffsetDays(-2, 9, 0),
    )

    // 示例面试记录（包含本周待面试 & 已完成面试）
    insertInterview.run(
      'itv_demo_001',
      'cnd_demo_003',
      'job_demo_002',
      '产品一面',
      localDateTimeOffsetDays(1, 14, 30),
      'https://meet.dootask.com/pm-round1',
      JSON.stringify([1]),
      JSON.stringify([{ userid: 1, nickname: '林语桐（HRBP）' }]),
      'scheduled',
      '重点考察 B 端复杂表单与跨端产品抽象能力',
      1,
      isoOffsetDays(-1, 16, 15),
      isoOffsetDays(-1, 16, 15),
    )

    insertInterview.run(
      'itv_demo_002',
      'cnd_demo_004',
      'job_demo_001',
      '技术一面',
      localDateTimeOffsetDays(-3, 15, 0),
      '上海总部 3F 会议室 B',
      JSON.stringify([1]),
      JSON.stringify([{ userid: 1, nickname: '陈志远（技术招聘）' }]),
      'completed',
      '架构设计与 React 性能深度访谈',
      1,
      isoOffsetDays(-5, 10, 0),
      isoOffsetDays(-3, 17, 0),
    )

    insertInterview.run(
      'itv_demo_003',
      'cnd_demo_004',
      'job_demo_001',
      '技术复试',
      localDateTimeOffsetDays(0, 16, 0),
      'https://meet.dootask.com/tech-round2',
      JSON.stringify([1]),
      JSON.stringify([{ userid: 1, nickname: '陈志远（技术招聘）' }]),
      'scheduled',
      '系统稳定性、安全边界与团队协作深度评估',
      1,
      isoOffsetDays(-1, 18, 5),
      isoOffsetDays(-1, 18, 5),
    )

    insertInterview.run(
      'itv_demo_004',
      'cnd_demo_005',
      'job_demo_003',
      '业务终面',
      localDateTimeOffsetDays(-4, 10, 30),
      '深圳南山会议室 201',
      JSON.stringify([1]),
      JSON.stringify([{ userid: 1, nickname: '林语桐（HRBP）' }]),
      'completed',
      '客户成功案例复盘与续费策略演练',
      1,
      isoOffsetDays(-6, 11, 0),
      isoOffsetDays(-4, 12, 0),
    )

    // 示例结构化面评记录
    insertEval.run(
      'evl_demo_001',
      'itv_demo_002',
      'cnd_demo_004',
      1,
      '陈志远（技术招聘）',
      '',
      5,
      4,
      5,
      'strong_yes',
      '工程基础非常扎实，对前后端边界、缓存一致性与安全防护都有一线实战思考，手写状态机与并发控制题一次通过，强烈推荐进入复试。',
      isoOffsetDays(-3, 17, 15),
      isoOffsetDays(-3, 17, 15),
    )

    insertEval.run(
      'evl_demo_002',
      'itv_demo_004',
      'cnd_demo_005',
      1,
      '林语桐（HRBP）',
      '',
      5,
      5,
      4,
      'strong_yes',
      '沟通极具亲和力且数据意识强，能把客户健康度模型讲得很透彻，建议直接进入发 Offer 环节。',
      isoOffsetDays(-4, 12, 30),
      isoOffsetDays(-4, 12, 30),
    )

    insertEval.run(
      'evl_demo_003',
      null,
      'cnd_demo_006',
      1,
      '陈志远（技术招聘）',
      '',
      5,
      5,
      5,
      'strong_yes',
      '全栈综合能力均衡，组件抽象与工程洁癖非常契合团队文化，最终顺利录用入职。',
      isoOffsetDays(-10, 17, 0),
      isoOffsetDays(-10, 17, 0),
    )

    db.prepare(
      'INSERT OR REPLACE INTO sys_settings (key, value) VALUES (?, ?)',
    ).run(`app_code_seq_${year}`, '6')
  })

  tx()
}

export function getDb(): Database.Database {
  const g = globalThis as unknown as Record<
    symbol,
    Database.Database | undefined
  >
  if (g[DB_SYMBOL]) {
    return g[DB_SYMBOL]!
  }

  const dbPath = resolveDbPath()
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }

  const db = new Database(dbPath)
  initSchema(db)
  seedDemoDataIfEmpty(db)

  g[DB_SYMBOL] = db
  return db
}

export function resetDbForTesting(options?: {
  seed?: boolean
}): Database.Database {
  const g = globalThis as unknown as Record<
    symbol,
    Database.Database | undefined
  >
  if (g[DB_SYMBOL]) {
    try {
      g[DB_SYMBOL]!.close()
    } catch {
      // ignore
    }
  }
  const db = new Database(':memory:')
  initSchema(db)
  if (options?.seed) {
    seedDemoDataIfEmpty(db)
  }
  g[DB_SYMBOL] = db
  return db
}
