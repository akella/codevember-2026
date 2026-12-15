import { canvasMap, finish, rng } from './build.js'

// Lettering is drawn at 1024 x 512 design units. Separate outlines, cap
// widths and gestures let each wall carry a different hand.
function marker(c, random) {
  function stroke(d, color, width, x = 0, y = 0) {
    c.save()
    c.translate(x, y)
    c.lineJoin = c.lineCap = 'round'
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke(new Path2D(d))
    c.restore()
  }
  function fill(d, color) {
    c.fillStyle = color
    c.fill(new Path2D(d), 'evenodd')
  }
  function flecks(x, y, radius, color, n = 180) {
    c.save()
    c.fillStyle = color
    for (let i = 0; i < n; i++) {
      const a = random(0, 6.283)
      const r = radius * random() ** 1.5
      c.beginPath()
      c.globalAlpha = random(0.18, 0.83)
      c.arc(x + Math.cos(a)*r, y + Math.sin(a)*r, random(0.5, 1.9) ** 1.6, 0, 6.284)
      c.fill()
    }
    c.restore()
  }
  return { stroke, fill, flecks }
}

// A fat-cap signature, looped e's, a long descending j and a dry return
// stroke. The period is deliberately distinct from the dot above the j.
function three(c, { stroke, fill, flecks }) {
  const ink = '#11161a', orange = '#d55723', rim = '#ddd5af'
  c.transform(1,-.075,-.128,1,33,37)
  const letters = [
    'M148 99 Q123 170 119 257 C114 326 154 308 196 257 M44 203 Q114 174 234 169',
    'M265 89 Q224 178 216 299 C246 205 324 130 299 245 Q271 342 332 265',
    'M358 190 L340 295 Q373 182 422 180 Q443 179 428 211',
    'M412 254 C490 240 525 172 478 180 C438 187 391 292 452 297 Q491 301 541 240',
    'M535 251 C607 245 649 164 596 179 C548 193 495 301 568 301 Q602 301 637 266',
    'M746 188 C739 265 737 412 655 409 C612 406 653 356 779 294',
    'M918 198 C938 145 796 172 805 209 C817 242 922 221 901 258 C873 305 771 316 786 273 L811 258',
  ].join(' ')
  const marks = 'M675 279 l-5 11 M753 126 l17 -18'
  const cut = 'M116 381 Q356 304 640 327 Q455 338 237 397 Q465 344 599 349'
  flecks(149,366,61,ink)
  flecks(820,321,54,orange)
  flecks(408,161,70,ink,90)
  stroke(cut,orange,19,1,7)
  stroke(cut,ink,9)
  stroke('M786 353 L960 315 L917 310 M872 351 L938 339',orange,12)
  stroke(letters, '#21161452',57,6,11)
  stroke(letters, rim,48,-3,-1)
  stroke(letters, ink,37,2,3)
  stroke(letters, ink,21,-5,2)
  stroke(marks,rim,58)
  stroke(marks,ink,44)
  stroke('M757 119 l10 -8', orange,20)
  fill('M24 210 L73 172 82 194 Z M257 107 L278 54 280 93 Z M351 269 L314 336 341 296 Z M965 294 L920 267 933 299 Z',ink)
  stroke('M290 89 L314 55 M314 110 L353 80 M57 252 l-20 31 M936 226 l25 -25',orange,10)
  stroke('M54 192 Q101 177 161 169 M246 122 L232 165 M422 248 Q434 211 456 196 M553 211 L571 192 M819 187 Q850 168 892 170', '#ebdfbd89',4)
  stroke('M344 133 Q530 87 686 130 L625 136 M786 118 l38 -27',ink,8)
  stroke('M168 365 Q336 321 504 318 M776 367 L894 346',rim,4)
}

// Soft silver throw-up with hollow counters and an ochre drop shadow.
function doob(c, { stroke, fill, flecks }) {
  const ink = '#171a22', ochre = '#c77a26'
  c.transform(1,-.025,-.058,1,15,10)
  const shapes = [
    'M58 318 Q49 253 76 185 C93 147 131 158 133 190 Q176 134 203 182 C268 124 295 201 273 309 Q270 341 217 333 L211 240 L194 328 Q160 352 144 320 L140 244 L116 332 Q74 354 58 318 Z',
    'M272 324 Q252 261 278 185 Q300 144 337 184 Q397 121 394 197 Q394 226 353 238 L346 324 Q310 350 272 324 Z',
    'M444 185 L464 99 Q487 62 532 101 L506 318 C485 353 452 341 441 326 C341 385 355 160 444 185 Z M436 234 Q414 249 427 281 Q442 280 444 234 Z',
    'M508 243 C517 138 678 137 653 265 C633 372 478 366 508 243 Z M575 228 Q555 289 583 275 Q604 233 585 221 Z',
    'M647 222 C665 128 817 149 789 265 C763 374 607 352 647 222 Z M707 225 Q687 292 717 270 Q737 221 716 221 Z',
    'M778 311 L804 109 C811 69 872 73 877 104 L855 180 C979 115 953 357 843 322 Q788 341 778 311 Z M847 269 Q882 268 872 221 Q861 215 851 223 Z',
  ]
  const shadow=shapes.join(' ')
  flecks(181,344,70,ink)
  flecks(787,159,74,ochre)
  stroke(shadow,ochre,65,9,10)
  stroke(shadow,ink,45,6,9)
  const silver=c.createLinearGradient(0,145,28,330)
  silver.addColorStop(0,'#e5e0c7')
  silver.addColorStop(.61,'#b4c0bd')
  silver.addColorStop(1,'#829593')
  for (const path of shapes) {
    fill(path,ink)
    stroke(path,ink,23)
    fill(path,silver)
    stroke(path,ink,12)
  }
  const crown='M119 141 L98 82 L150 104 L181 49 L209 102 L267 68 L228 135 Q172 123 119 141 Z'
  fill(crown, ochre)
  stroke(crown,ink,9)
  stroke('M83 247 L95 196 M164 204 Q182 175 187 190 M289 226 L300 188 M478 122 L483 110 M542 209 Q564 180 596 189 M675 201 Q691 179 716 181 M824 131 L829 107 M868 192 Q902 176 910 210','#fff4d1',8)
  stroke('M197 388 L529 369 M596 370 L833 356 L766 379 M881 374 L944 340',ink,12)
  stroke('M300 397 L474 379 M928 151 L960 132',ochre,6)
}

// Thin, sharp red script. A long first cross stroke and a whip-like
// underline tie the descending p to the final e.
function spite(c, { stroke, fill, flecks }) {
  const oxide='#8d231c', dark='#301c21', cream='#eee2bf'
  c.transform(1,-.102,-.16,1,36,52)
  const script=[
    'M129 111 L86 312 L167 240 M40 181 L239 151',
    'M236 79 L167 309 Q301 102 270 221 L254 294 L302 250',
    'M292 254 C366 224 410 154 363 182 C309 211 247 344 392 260',
    'M505 175 Q432 177 397 227 L483 249 Q453 286 374 303 L406 276',
    'M543 182 L469 402 M531 222 Q590 141 625 190 Q654 224 508 283',
    'M684 191 L649 295 L725 238 M701 128 L729 99',
    'M802 109 L730 304 L819 245 M679 180 L891 148',
    'M810 253 C906 225 939 145 882 180 C831 210 728 366 957 251',
  ].join(' ')
  flecks(145,316,54,oxide)
  flecks(897,297,69,dark)
  stroke('M70 376 Q234 299 457 337 M547 343 Q701 319 921 314 L835 354 M876 354 L945 331',dark,14)
  stroke(script,cream,40,-3,2)
  stroke(script,dark,30,4,6)
  stroke(script,oxide,23,-1,0)
  stroke('M297 138 L434 96 L404 129 L608 89 M435 381 L470 417 L537 365 M571 368 L825 331 M921 206 L958 179',oxide,11)
  fill('M210 112 L250 45 239 118 Z M88 294 L69 340 122 289 Z M467 399 L457 438 487 392 Z M699 175 L867 131 926 143 Z M801 282 L766 324 830 293 Z',oxide)
  stroke('M110 147 L76 169 M223 99 L195 176 M308 235 L345 199 M407 218 L453 185 M545 198 L563 179 M801 107 L753 220 M857 207 L884 180',cream,4)
}

export function graffiti(name) {
  const designs = { 'three.js': three, mrdoob: doob, thespite: spite }
  const r = rng(9307 + name.charCodeAt(2))
  const map = canvasMap(1536, 768, (c, w, h) => {
    // The offline irradiance baker skips transparent surfaces.
    if (typeof Path2D === 'undefined') return
    c.save()
    c.scale(w / 1024,h / 512)
    designs[name](c,marker(c,r))
    c.restore()
    // Sample the actual paint mask for runs. Drips are vertical regardless
    // of the pitch of the hand, and inherit the colour of the wet deposit.
    const data=c.getImageData(0,0,w,h).data
    for (let i=0;i<170;i++) {
      const x=Math.floor(r(45,w-45)), y=Math.floor(r(196,536))
      const k=4*(x+w*y)
      if (data[k+3]<205 || data[k]>160) continue
      const radius=r(.7,3.3)
      const end=Math.min(h-10,y+34+r()**1.4*135)
      c.fillStyle='rgba('+data[k]+','+data[k+1]+','+data[k+2]+',.83)'
      c.beginPath()
      c.moveTo(x-radius*1.5,y)
      c.lineTo(x+radius*1.4,y)
      c.lineTo(x+radius*.49,end)
      c.lineTo(x-radius*.34,end)
      c.fill()
      c.beginPath()
      c.arc(x,end,radius*.92,0,6.284)
      c.fill()
    }
    // Paint has come away where the concrete has flaked.
    c.globalCompositeOperation='destination-out'
    for(let i=0;i<41800;i++){
      const chip=r()**5
      c.globalAlpha=r(.17,.89)
      c.fillRect(r(0,w),r(0,h),.7+chip*5.9,r(.7,3.4)+chip*4.1)
    }
  })
  const material = finish(0xffffff, 0.93, 0, { map, transparent: true, depthWrite: false, opacity: .92 })
  material.name = 'paint / ' + name
  material.userData.order = 2
  return material
}
