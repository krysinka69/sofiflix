import { describe, expect, it } from 'vitest';
import { pictureLink, square } from '../src/lib/picture';

describe('links to pictures', () => {
  it('are taken as they are pasted', () => {
    expect(pictureLink(' https://example.com/a/me.jpg?w=200 ')).toBe('https://example.com/a/me.jpg?w=200');
    expect(pictureLink('example.com/me.png')).toBe('https://example.com/me.png');
    expect(pictureLink('data:image/jpeg;base64,/9j/4AAQ')).toBe('data:image/jpeg;base64,/9j/4AAQ');
  });
  it('are always asked for over https', () => {
    expect(pictureLink('http://example.com/me.jpg')).toBe('https://example.com/me.jpg');
  });
  it('are not anything else', () => {
    for (const text of ['', 'me', 'me.jpg', 'my cat', 'https://', 'https://example.com', 'data:text/html,<b>', 'javascript:alert(1)', 'file:///me.jpg']) expect([text, pictureLink(text)]).toEqual([text, null]);
  });
});

describe('the square cut from a picture', () => {
  it('is the middle of a wide one, and keeps more of the top of a tall one', () => {
    expect(square(300, 100)).toEqual({ x: 100, y: 0, side: 100 });
    expect(square(100, 400)).toEqual({ x: 0, y: 100, side: 100 });
    expect(square(50, 50)).toEqual({ x: 0, y: 0, side: 50 });
  });
});
