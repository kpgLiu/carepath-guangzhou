// Decorative waterfront drawn inline so it is also available in the offline shell.
export function Guangzhou() {
  const towers = [[83, 22, 68], [111, 18, 46], [132, 23, 97], [161, 31, 76], [201, 17, 58],
    [224, 38, 50], [270, 12, 81], [289, 26, 103], [322, 18, 80], [343, 30, 68],
    [446, 18, 79], [469, 30, 125], [507, 45, 85], [558, 28, 109], [591, 20, 61]];
  return <svg viewBox="0 0 610 326" aria-hidden="true" className="needs-landscape" preserveAspectRatio="xMaxYMax meet">
    <defs>
      <linearGradient id="sky" x2=".2" y2="1">
        <stop stopColor="#b8e4e0"/><stop offset=".68" stopColor="#ffefc6"/><stop offset="1" stopColor="#ffe6ba"/>
      </linearGradient>
      <linearGradient id="river" x2=".3" y2="1">
        <stop stopColor="#a0ded2"/><stop offset="1" stopColor="#5bb8ad"/>
      </linearGradient>
      <linearGradient id="tower">
        <stop stopColor="#0f696b"/><stop offset=".6" stopColor="#389897"/><stop offset="1" stopColor="#196f75"/>
      </linearGradient>
      <linearGradient id="fade">
        <stop stopColor="#e3f5ef"/><stop offset=".16" stopColor="#e3f5ef" stopOpacity=".91"/>
        <stop offset=".56" stopColor="#e3f5ef" stopOpacity="0"/>
      </linearGradient>
      <pattern id="lit" width="7" height="9" patternUnits="userSpaceOnUse"><path d="M1 2h3" stroke="#ebffdf" opacity=".45"/></pattern>
    </defs>
    <path fill="url(#sky)" d="M0 0h610v326H0z"/>
    <circle cx="329" cy="117" r="62" fill="#ffbd76"/>
    <path d="M190 122h107c-10-7-26-8-33-6-9-19-28-14-33-8-14-3-30 4-41 14Zm244-47h130c-3-6-18-10-28-9-10-18-34-19-44-4-20-9-31 0-35 6q-12 0-23 7" fill="#fffef2" opacity=".87"/>
    <g fill="none" stroke="#388280" strokeLinecap="round" strokeWidth="2.2">
      <path d="M233 64q10 0 14 8q2-10 14-13m17 25q8-1 12 6q2-8 12-8M482 29q6-2 10 5q3-7 10-6"/>
    </g>
    <path fill="#95cfbe" d="M0 222l185-61 57 15 105-39 55 30 125-37 83-49v178H0"/>
    <g fill="#77bbb3">{towers.map(([x,w,h]) => <g key={x}>
      <rect x={x} width={w} y={245-h} height={h}/>
      <rect x={x+2} width={w*.7} y={246-h} height={h-1} fill="url(#lit)"/>
    </g>)}</g>
    <g fill="#409c99">
      <path d="M167 237l6-105 9-2 4-41 7-1 2 44 8 3 7 102zm66 0-2-113 7-19 17-4 6 24 3 112ZM508 237V114l9-15h12l7 17v121M566 244V166l24-5v83"/>
      <path d="M208 238v-64h14v64m137 0v-59h29v59m73 0V136l20 2 11 100"/>
    </g>
    <path d="M241 111v120m8-120v120M519 109v121m8-117v117m-338-90v90" stroke="#98e0cd" strokeWidth="2"/>
    <path fill="url(#tower)" d="M395 83h43q-35 68-1 161h-55q35-82 13-161Z"/>
    <g stroke="#106c6a" fill="none" strokeLinecap="round">
      <path d="M412 75V16m5 54V41" strokeWidth="2.3"/>
      <path d="M412 83V41" strokeWidth="5"/>
      <path d="M398 78l29-3m-30 8 36-3m-34 9 35-2" strokeWidth="5"/>
    </g>
    <g fill="none" stroke="#b5ebce" strokeWidth="1.3">
      {Array.from({length:8}, (_,i) => <g key={i}>
        <path d={'M'+(396+i*5)+' 90 Q'+(433-i*5)+' 144 '+ (386+i*7)+' 242'}/>
        <path d={'M'+(396+i*5)+' 90 Q'+(406+i*2)+' 155 '+ (432-i*7)+' 242'}/>
      </g>)}
    </g>
    <path d="M0 249q82-46 173-29 51-17 80-4 83-22 132 12 39-10 62-1 79-32 163-8v34H0Z" fill="#248c7c"/>
    <path fill="url(#river)" d="M0 244h610v82H0Z"/>
    <path fill="#ffe4a9" d="M314 244h50l-46 5 36 4-63 4 37 4-21 2-34-1 25-10-18-1zm-56 30h62l-78 4zm10 8h25l-41 4z"/>
    <path d="M167 240q92-112 218 0m42 0q88-69 199-17" stroke="#edf5d6" strokeWidth="5" fill="none"/>
    <path d="M165 238h445m-385-6v16m120-16v16m148-16v16m66-16v16" fill="none" stroke="#13796f" strokeWidth="6"/>
    <g stroke="#fffae4" strokeWidth="2" strokeLinecap="round" opacity=".9">
      <path d="M230 253h41m-82 32h35m136-26h47m14 36h94m-31-41h28M320 314h61m-7-34h54m76 24h42"/>
    </g>
    <g transform="translate(302 268)">
      <path d="M1 17l91-3-15 11H15Z" fill="#154e58"/>
      <path d="M14 16V6h56l11 9Z" fill="#fff7d7"/>
      <path d="M10 5h60" stroke="#f08b52" strokeWidth="4"/>
      <path d="M20 11h46" stroke="#267877" strokeDasharray="6 3" strokeWidth="5"/>
      <path d="M1 20l83-2" stroke="#f38849" strokeWidth="3"/>
      <path d="M6 26l-52 3h107" stroke="#e7fee8" strokeWidth="2" fill="none"/>
    </g>
    <g fill="#227c69">
      <path d="M610 150q-27 14-21 58-42-45-58-28 18 53 50 57-35 4-55 29 25 16 53-4l31 48"/>
      <path d="M610 270q-27-35-83 1 19 31 68 9l-25 46h40"/>
    </g>
    <path fill="#0f6058" d="M610 215q-28 26-21 64-18-41-53-48 0 31 33 56-61-36-77-6 17 29 67 23-50-1-81 22h132Z"/>
    <path d="M597 326q-44-28-68-10-34-30-72-6-29-13-61 16" fill="#388b6c"/>
    <path fill="url(#fade)" d="M0 0h610v326H0Z"/>
  </svg>;
}
