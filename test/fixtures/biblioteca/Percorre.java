import java.util.List;

public class Percorre {
    public static void main(String[] args) {
        List<Integer> notas = List.of(7, 3, 5);
        notas.forEach(n -> {
            int dobro = n * 2;
            System.out.println(dobro);
        });
        System.out.println("fim");
    }
}
