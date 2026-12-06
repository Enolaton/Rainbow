import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, PRIVACY_UPDATED, SERVICE_NAME } from "@/lib/site";

export const metadata: Metadata = {
  title: `개인정보처리방침 · ${SERVICE_NAME}`,
};

const h2 = "mt-6 mb-2 text-base font-semibold";
const ul = "list-disc pl-5 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300";
const p = "text-sm leading-relaxed text-zinc-700 dark:text-zinc-300";

export default function PrivacyPage() {
  return (
    <main className="mx-auto min-h-screen max-w-md px-4 py-10">
      <h1 className="text-2xl font-bold tracking-tight">개인정보처리방침</h1>
      <p className="mt-1 text-xs text-zinc-500">시행·최종 수정일: {PRIVACY_UPDATED}</p>
      <p className={`${p} mt-4`}>
        {SERVICE_NAME}(이하 ‘서비스’)는 이용자의 개인정보를 꼭 필요한 만큼만 받고, 아래와 같이 처리합니다.
      </p>

      <h2 className={h2}>1. 받는 정보와 쓰는 목적</h2>
      <ul className={ul}>
        <li>
          <b>로그인</b>: 이메일 주소 또는 카카오·구글 계정의 식별 정보(이메일, 고유 ID). 계정 확인과 로그인 유지에 씁니다.
        </li>
        <li>
          <b>프로필</b>(가입 시 입력): 닉네임, 출생연도, 성별(선택), 주로 있는 동네·직장·학교 동네(선택, 동 이름까지만), 하루 예산(선택), 이동수단(선택), 좋아하는 것·피하고 싶은 것. 그룹에 맞는 장소 추천에 씁니다. 다른 그룹원에게는 닉네임과 연령대(예: 20대), 취향만 보입니다.
        </li>
        <li>
          <b>나들이 조건</b>: 그날의 출발 지역(이름과 좌표를 소수점 셋째 자리까지, 약 100m 단위), 오늘의 기분, 이동 허용도. 이동시간 계산과 추천에 쓰고, 출발 지역은 본인에게만 보입니다.
        </li>
        <li>
          <b>이용 기록</b>: 그룹 가입, 나들이 요청, 추천 결과, 투표, 확정한 일정. 서비스 제공을 위해 씁니다.
        </li>
        <li>
          <b>로그인 유지 쿠키</b>: 로그인 상태를 유지하는 데만 쓰고, 광고나 추적에는 쓰지 않습니다.
        </li>
      </ul>
      <p className={`${p} mt-2`}>상세 주소, 전화번호, 정확한 실시간 위치는 받지 않습니다. 만 14세 미만은 가입할 수 없습니다.</p>

      <h2 className={h2}>2. 보관 기간</h2>
      <p className={p}>
        회원 탈퇴 시 프로필, 내가 입력한 나들이 조건, 투표를 바로 삭제합니다. 내가 만든 그룹은 가장 오래된 다른 멤버에게 넘어가고, 혼자 있는 그룹은 함께 삭제됩니다. 법령에서 따로 보관하라고 정한 정보는 현재 받지 않습니다.
      </p>

      <h2 className={h2}>3. 제3자 제공과 처리 위탁</h2>
      <p className={p}>이용자의 정보를 제3자에게 판매하거나 광고 목적으로 제공하지 않습니다. 서비스 운영을 위해 아래 업체의 서비스를 사용합니다.</p>
      <ul className={`${ul} mt-2`}>
        <li>Supabase: 데이터베이스와 로그인 처리(서버 위치: 호주 시드니)</li>
        <li>Vercel: 웹 서비스 호스팅(미국 등 해외 인프라 포함)</li>
        <li>카카오: 대중교통·도보 이동시간 계산과 주변 식당·카페 검색. 출발 지역과 장소의 좌표만 보내고, 이름·이메일 등 이용자를 알아볼 수 있는 정보는 보내지 않습니다.</li>
      </ul>
      <p className={`${p} mt-2`}>
        위 업체는 서비스 제공에 필요한 범위에서만 정보를 처리하며, 서버가 해외에 있어 정보가 국외로 이전될 수 있습니다. 동의하지 않으실 수 있으나, 이 경우 서비스를 이용할 수 없습니다.
      </p>

      <h2 className={h2}>4. 이용자의 권리</h2>
      <p className={p}>
        <Link href="/profile" className="underline">내 정보</Link>에서 언제든 정보를 보고 수정하거나 회원 탈퇴로 삭제할 수 있습니다. 그 밖의 열람·정정·삭제·처리정지 요청은 아래 문의처로 보내 주세요.
      </p>

      <h2 className={h2}>5. 정보 보호 조치</h2>
      <p className={p}>
        다른 사람의 출발 지역은 데이터베이스 접근 규칙으로 본인에게만 보이게 하고, 추천 결과에는 개인별 출발지와 이동시간을 남기지 않습니다. 접속 구간은 암호화(HTTPS)합니다.
      </p>

      <h2 className={h2}>6. 문의처</h2>
      <p className={p}>
        {CONTACT_EMAIL ? (
          <a href={`mailto:${CONTACT_EMAIL}`} className="underline">{CONTACT_EMAIL}</a>
        ) : (
          "문의 이메일은 준비 중입니다."
        )}
      </p>

      <h2 className={h2}>7. 방침이 바뀔 때</h2>
      <p className={p}>내용이 바뀌면 이 페이지의 수정일과 함께 알립니다.</p>

      <p className="mt-8 text-center">
        <Link href="/" className="text-sm text-zinc-500 underline">홈으로</Link>
      </p>
    </main>
  );
}
