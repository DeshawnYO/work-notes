// Only labels and suggested wording vary. The server validates every decision.
const ReminderActions = (() => {
  const followups = {
    quote: ['安排询价','报价已收到','不追价了','跟进供应商报价','报价单有回音了吗？'],
    approval: ['跟进审批','已有批复','不再催批','确认审批结果','审批那边有消息了吗？'],
    review: ['跟进排期','排期已定','不用再问','确认研发排期','评审过后，开工时间定了吗？'],
    drill: ['安排复盘','已复盘','不用复盘','核对演练结果','演练结束了，有没有想再核对的地方？'],
    release: ['安排验证','已核对','不再跟进','确认上线效果','上线后的第一轮反馈怎么样？'],
    feedback: ['追一下反馈','已有回复','不用再问','确认反馈','对方回消息了吗？'],
    meeting: ['约个时间','已沟通','不用约了','确认沟通时间','要不要留个时间，和大家碰一下？'],
    blocked: ['安排协调','已解决','不再催了','跟进协调进展','遇到卡点了？要不要找人一起想想办法？'],
    due: ['安排后续','已处理','不再跟进','跟进进度','到了约好的日子，事情进展得怎么样？'],
    check: ['再跟一步','已核实','不用核实','核实后续结果','后续那一步忙完了，结果也确认了吗？'],
    other: ['记个待办','已处理','不跟了','跟进','还想再跟进一下吗？']
  };
  function scene(c) {
    if(c.decision==='待核对结果')return 'check';
    if(['review','drill','release','quote','approval'].includes(c.stage))return c.stage;
    const text=[c.title,c.question].join(' ');
    for(const [pattern,key] of [
      [/阻塞|延期|卡点|故障|无法推进/,'blocked'],[/询价|报价/,'quote'],[/审批|批复|报批/,'approval'],
      [/排期|开工|需求评审/,'review'],[/回音|反馈|答复|回复/,'feedback'],[/开会|约时间|约会|约谈/,'meeting']
    ])if(pattern.test(text))return key;
    return c.stage==='due'?'due':'other';
  }
  function card(c) {
    const brief=c.kind==='brief',risk=['coordinate','risk'].includes(c.stage);
    const [plan,done,stop,prefix,ask]=followups[scene(c)];
    const count=brief&&c.refs.length>1?c.refs.length+' 项':'';
    const message=risk?'要不要把卡在哪儿、需要谁帮忙写清楚？':
      brief?'想跟'+(c.audience||'领导')+'同步一下吗？我可以先理一版要点。':
      c.proposal?'我把下一步拟在 '+c.suggested_day+' 了，看看合适吗？':
      c.stage==='model'&&c.description?c.description:ask;
    return {
      message, title:(risk?'协调':brief?'汇报':prefix)+' · '+c.title,
      primary:brief?['brief',risk?'整理协调要点':count?'合并整理':'整理汇报']:['follow',c.proposal?'核对待办':plan],
      done:brief?['已汇报',risk?'已汇报风险':'已汇报']:['已闭环',done],
      later:['稍后','下个工作日'],
      close:brief?['暂不汇报',count?(count+'都不报'):(risk?'无需协调':'这次不汇报')]:['无需跟进',stop],
      open:risk?'查看风险':brief?'查看汇报建议':'查看跟进'
    };
  }
  function question(job) {
    const key=scene(job);
    const [plan,done,stop]=followups[key];
    const schedule=key==='review'||!!job.requirements?.length;
    const reply=schedule?'登记排期':key==='quote'?'记录报价':key==='approval'?'登记批复':done==='已处理'?'记录进展':'记录反馈';
    const example=schedule?'例如，研发说下周三开工':key==='quote'?'例如，供应商已发来报价单':key==='approval'?'例如，审批通过，等签字':'说说最新进展吧';
    return {plan,reply,stop,schedule,example};
  }
  return {card,question};
})();
