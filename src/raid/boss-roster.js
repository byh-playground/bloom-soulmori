const bosses = [
    { form: 'bear', name: '이끼발 바위곰', phases: ['이끼 갑옷', '호박석 노출'] },
    { form: 'boar', name: '돌뿔 멧돼지', phases: ['바위 갈기', '격노'] },
    { form: 'toad', name: '종지기 두꺼비', phases: ['청동 종', '종의 울림'] },
    { form: 'wyvern', name: '폭풍 비룡', phases: ['뇌운', '폭풍'] },
    { form: 'twins', name: '쌍둥이 멧돼지', phases: ['쌍둥이', '동시 격노'] },
    { form: 'storm', name: '폭풍의 각성 거수', phases: ['폭풍 갑주', '코어 폭주'] },
];

export class BossRoster {
    static forTier(tier) {
        const boss = bosses[tier - 1];
        if (!boss) throw new RangeError(`알 수 없는 보스 단계 ${tier}`);
        return boss;
    }
}
