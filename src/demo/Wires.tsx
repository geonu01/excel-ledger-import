import { useLayoutEffect, useState, type RefObject } from 'react'

export interface Wire {
  rowNumber: number
  kind: 'duplicate' | 'invalid'
}

interface Line extends Wire {
  d: string
  from: [number, number]
  to: [number, number]
}

const visibleWithin = (y: number, box: DOMRect) => y > box.top + 4 && y < box.bottom - 4

/**
 * 엑셀의 줄과 확인 화면의 줄을 선으로 잇는다. 넓은 화면에서만 보이고,
 * 어느 한쪽이 스크롤로 가려진 줄은 잇지 않는다. 장식이라 화면 낭독기에서는 숨긴다.
 */
export function Wires({ stage, wires }: { stage: RefObject<HTMLElement | null>; wires: Wire[] }) {
  const [lines, setLines] = useState<Line[]>([])

  useLayoutEffect(() => {
    const root = stage.current
    if (!root) return
    let frame = 0

    const measure = () => {
      frame = 0
      const origin = root.getBoundingClientRect()
      const sheet = root.querySelector('.sheet-scroll')
      const list = root.querySelector('.review-list')
      const panel = root.querySelector('.panel')
      if (!sheet || !list || !panel) return setLines([])
      const sheetBox = sheet.getBoundingClientRect()
      const listBox = list.getBoundingClientRect()
      const panelBox = panel.getBoundingClientRect()
      if (panelBox.left < sheetBox.right + 24) return setLines([])

      setLines(
        wires.flatMap((wire) => {
          const from = root.querySelector(`[data-sheet-row="${wire.rowNumber}"]`)
          const to = root.querySelector(`[data-review-row="${wire.rowNumber}"] .anchor`)
          if (!from || !to) return []
          const fromBox = from.getBoundingClientRect()
          const toBox = to.getBoundingClientRect()
          const fromY = fromBox.top + fromBox.height / 2
          const toY = toBox.top + toBox.height / 2
          if (!visibleWithin(fromY, sheetBox) || !visibleWithin(toY, listBox)) return []
          const [x1, y1] = [sheetBox.right - origin.left, fromY - origin.top]
          const [x2, y2] = [panelBox.left - origin.left, toY - origin.top]
          const middle = (x1 + x2) / 2
          return [
            {
              ...wire,
              from: [x1, y1] as [number, number],
              to: [x2, y2] as [number, number],
              d: `M${x1} ${y1}C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`,
            },
          ]
        }),
      )
    }
    const schedule = () => {
      frame ||= requestAnimationFrame(measure)
    }

    measure()
    const observer = new ResizeObserver(schedule)
    observer.observe(root)
    root.querySelectorAll('.sheet, .panel, .review-list').forEach((element) => observer.observe(element))
    root.addEventListener('scroll', schedule, true)
    void document.fonts.ready.then(schedule)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      root.removeEventListener('scroll', schedule, true)
    }
  }, [stage, wires])

  if (lines.length === 0) return null
  return (
    <svg className="wires" aria-hidden="true">
      {lines.map((line) => (
        <g key={line.rowNumber} data-kind={line.kind}>
          <path d={line.d} pathLength={1} />
          <circle cx={line.from[0]} cy={line.from[1]} r={4} />
          <circle cx={line.to[0]} cy={line.to[1]} r={4} />
        </g>
      ))}
    </svg>
  )
}
