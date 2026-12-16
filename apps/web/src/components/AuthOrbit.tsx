/** Fixed orbital geometry keeps the login artwork available before fonts, models or WebGL load. */
export function AuthOrbit() {
  return <svg className="auth-orbit" viewBox="0 0 520 174" fill="none" aria-hidden="true" focusable="false">
    <g transform="translate(262 86) rotate(-13)">
      <ellipse rx="220" ry="54" className="orbit-outer"/>
      <ellipse rx="177" ry="39" className="orbit-middle"/>
      <ellipse rx="118" ry="25" className="orbit-inner"/>
      <path d="M-218 -5C-204 -35 -131 -53 -39 -54M108 47C153 40 192 27 210 16" className="orbit-arc"/>
      <path d="M-182 28l-7 5M-105 -46l-2 -7M92 -48l3 -7M177 31l5 4" className="orbit-register"/>
      <circle cx="-146" cy="22" r="3" className="orbit-star"/><circle cx="84" cy="-22" r="2.8" className="orbit-star"/>
      <g transform="translate(169 -34)"><circle r="7" className="orbit-node-ring"/><circle r="3.4" className="orbit-star"/></g>
      <path d="M-5 0H5M0 -5V5" className="orbit-register"/>
    </g>
  </svg>;
}
