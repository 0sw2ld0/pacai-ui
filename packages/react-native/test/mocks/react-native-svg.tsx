import React from 'react';

type Props = Record<string, unknown> & { children?: React.ReactNode };
const host = (name: string) => (props: Props) => React.createElement(name, props, props.children);

const Svg = host('Svg');
export default Svg;
export const G = host('G');
export const Line = host('Line');
export const Path = host('Path');
export const Polyline = host('Polyline');
export const Rect = host('Rect');
export const Text = host('SvgText');
