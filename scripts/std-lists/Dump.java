import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.net.URI;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.ToolProvider;

/** Prints the everyday part of java.base as JSON: classes, and what is static on them. */
public class Dump {
  static final List<String> PACKAGES = List.of(
      "java.lang", "java.util", "java.util.function", "java.util.stream", "java.util.concurrent",
      "java.util.concurrent.atomic", "java.util.concurrent.locks", "java.util.regex", "java.io", "java.nio.file",
      "java.nio.charset", "java.math", "java.time", "java.time.format", "java.time.temporal", "java.text");

  static String quote(String text) {
    return "\"" + text.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
  }

  static String entry(String kind, String name, String detail) {
    return "[" + quote(kind) + "," + quote(name) + (detail == null ? "" : "," + quote(detail)) + "]";
  }

  /** Classes the compiler refuses to import: preview APIs, which reflection shows like any other. */
  static Set<String> refused(List<String> names) {
    var source = new SimpleJavaFileObject(URI.create("string:///Imports.java"), JavaFileObject.Kind.SOURCE) {
      @Override
      public CharSequence getCharContent(boolean ignoreEncodingErrors) {
        return names.stream().map(name -> "import " + name + ";").collect(Collectors.joining("\n")) + "\nclass Imports {}";
      }
    };
    var problems = new DiagnosticCollector<JavaFileObject>();
    ToolProvider.getSystemJavaCompiler().getTask(null, null, problems, List.of("-proc:none", "-d", "/tmp"), null, List.of(source)).call();
    return problems.getDiagnostics().stream()
        .filter(problem -> problem.getKind() == Diagnostic.Kind.ERROR)
        .map(problem -> names.get((int) problem.getLineNumber() - 1))
        .collect(Collectors.toSet());
  }

  public static void main(String[] args) throws Exception {
    List<Class<?>> types = new ArrayList<>();
    List<String> classes = new ArrayList<>();
    Map<String, String> members = new TreeMap<>();
    var runtime = FileSystems.getFileSystem(URI.create("jrt:/"));

    for (String name : PACKAGES) {
      Path folder = runtime.getPath("/modules/java.base/" + name.replace('.', '/'));
      List<String> files;
      try (Stream<Path> found = Files.list(folder)) {
        files = found.map(path -> path.getFileName().toString()).filter(file -> file.endsWith(".class") && !file.contains("$") && !file.contains("-")).sorted().toList();
      }
      for (String file : files) {
        Class<?> type = Class.forName(name + "." + file.substring(0, file.length() - 6), false, null);
        if (Modifier.isPublic(type.getModifiers())) types.add(type);
      }
    }

    Set<String> refused = refused(types.stream().map(Class::getName).toList());
    for (Class<?> type : types) {
      if (refused.contains(type.getName())) continue;
      classes.add(entry("c", type.getSimpleName(), type.getPackageName()));

      Map<String, String> statics = new TreeMap<>();
      for (Field field : type.getFields()) {
        if (field.getDeclaringClass() == type && Modifier.isStatic(field.getModifiers())) statics.put(field.getName(), entry("v", field.getName(), null));
      }
      for (Class<?> inner : type.getClasses()) {
        if (inner.getDeclaringClass() == type) statics.put(inner.getSimpleName(), entry("c", inner.getSimpleName(), null));
      }
      Map<String, List<Method>> methods = Arrays.stream(type.getMethods())
          .filter(method -> method.getDeclaringClass() == type && Modifier.isStatic(method.getModifiers()))
          .collect(Collectors.groupingBy(Method::getName, TreeMap::new, Collectors.toList()));
      methods.forEach((method, overloads) -> {
        String parameters = Arrays.stream(overloads.get(0).getParameterTypes()).map(Class::getSimpleName).collect(Collectors.joining(", ", "(", ")"));
        statics.put(method, entry("f", method, overloads.size() > 1 ? "(…)" : parameters.length() <= 60 ? parameters : null));
      });
      if (!statics.isEmpty()) members.putIfAbsent(type.getSimpleName(), "[" + String.join(",", statics.values()) + "]");
    }
    System.out.println("{\"source\":" + quote("Java " + Runtime.version().feature() + " (java.base)") + ",\"globals\":[" + String.join(",", classes) + "],\"members\":{"
        + members.entrySet().stream().map(each -> quote(each.getKey()) + ":" + each.getValue()).collect(Collectors.joining(",")) + "}}");
  }
}
