const ReceiptTrace = (() => {
  const phrases = [
    '영수증 조회·출력', '영수증 조회', '영수증 보기', '영수증 모으기', '영수증 다운로드',
    '신용카드 매출전표', '통합카드영수증', '카드영수증', '현금영수증', '구매영수증', '선불전자영수증',
    '매출전표', '영수증', '일괄 출력', '인쇄', '출력', 'PDF로 저장', '다운로드', '저장',
    '조회', '검색', '결제상세', '주문상세', '결제내역', '주문내역', '기간 선택', '전체 선택',
    '선택 해제', '닫기', '다음', '이전', '확인',
    '전자결재', '결재 상신', '결재 요청', '결재선 지정', '결재선', '결재자',
    '첨부파일', '파일 첨부', '임시저장', '지출결의서', '지출결의', '기안서', '기안',
    '상신', '작성', '등록', '전송', '수정', '승인', '반려', '제목', '본문', '삭제', '파일 선택'
  ];
  const compact = value => String(value ?? '').replace(/[\s·ㆍ]/g,'').toLowerCase();
  const routeWord = /^(?:(?:my)?(?:order|payment|purchase|receipt|history|transaction|cash|card|sale|tax|invoice|naver|pay|shopping|print|view|list|search|detail|download|popup|statement|summary|manage|integrated|home|cart|basket|index|main|all|total|show|select|v[1-9]|\/|_|-)+(?:\.nhn|\.do|\.help|\.html?)?)$/i;
  const labels = value => {
    const normalized=compact(value).slice(0,400);
    return phrases.filter(phrase=>normalized.includes(compact(phrase))).slice(0,5);
  };
  function safeURL(raw,base) {
    if(!raw) return null;
    try {
      const url=new URL(raw,base);
      if(url.protocol==='blob:') return {kind:'blob'};
      if(url.protocol==='data:') return {kind:'data'};
      if(url.protocol==='javascript:') return {kind:'script'};
      if(url.protocol!=='https:') return {kind:'other'};
      const host=url.hostname;
      const ecount=/(?:^|\.)ecount\.com$/.test(host);
      if(ecount && (host==='login.ecount.com' || /(?:^|\/)(?:login|logout|signin|auth)(?:\/|$)/i.test(url.pathname)))return {kind:'login'};
      if(!ecount && !/(?:^|\.)(?:pay\.naver\.com|shopping\.naver\.com)$/.test(host)) return {kind:'external'};
      const path=url.pathname.split('/').map(part=>routeWord.test(part)?part:part?'*':'').join('/');
      const query=[...new Set([...url.searchParams.keys()].filter(key=>/^(?:page|tab|type|category|format|method|fromDate|toDate|startDate|endDate|receiptType|orderId|paymentId|orderNo|productOrderNo|receiptId|receiptNo)$/i.test(key)))];
      const file=url.pathname.match(/\.(pdf|zip|png|html?|xlsx?)$/i)?.[1].toLowerCase();
      return {kind:ecount?'ecount':'naver',host,path,query,...(file?{file}:{})};
    }catch{return null;}
  }
  return {safeURL,labels};
})();
