import * as assert from 'node:assert/strict';
import { missingDebugger } from '../src/debuggers';

describe('debugger que falta', () => {
  it('sugere a extensão da linguagem', () => {
    assert.equal(missingDebugger('C:/a/Main.JAVA', () => false)?.install, 'vscjava.vscode-java-pack');
    assert.equal(missingDebugger('/a/main.go', () => false)?.label, 'Go');
  });

  it('não avisa quando já tem, nem para JavaScript', () => {
    assert.equal(missingDebugger('/a/Main.java', () => true), undefined);
    assert.equal(missingDebugger('/a/main.js', () => false), undefined);
    assert.equal(missingDebugger('', () => false), undefined);
  });

  it('no macOS, C e C++ pedem o CodeLLDB: lá a extensão C/C++ trava ao abrir uma coleção do C++', () => {
    const only = (id: string) => (other: string) => other === id;
    assert.equal(missingDebugger('/a/main.c', () => false, 'darwin')?.install, 'vadimcn.vscode-lldb');
    assert.equal(missingDebugger('/a/main.cpp', only('ms-vscode.cpptools'), 'darwin')?.label, 'CodeLLDB');
    assert.equal(missingDebugger('/a/main.c', only('ms-vscode.cpptools'), 'darwin'), undefined, 'em C ela funciona');
    assert.equal(missingDebugger('/a/main.cpp', only('vadimcn.vscode-lldb'), 'darwin'), undefined);
    assert.equal(missingDebugger('/a/main.cpp', () => false, 'linux')?.install, 'ms-vscode.cpptools');
    assert.equal(missingDebugger('/a/main.cpp', only('ms-vscode.cpptools'), 'win32'), undefined);
  });

  it('num fork, o debugger aberto resolve', () => {
    assert.equal(missingDebugger('/a/Main.cs', (id) => id === 'muhammad-sammy.csharp'), undefined);
  });
});
